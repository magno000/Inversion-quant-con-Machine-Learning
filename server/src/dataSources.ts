import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { inflateRawSync } from "node:zlib";

export type ConstituentRecord = { symbol: string; name: string; sector: string };
export type ProviderMetadata = {
  provider: string;
  cutoffDate: string | null;
  publicationDate: string | null;
  delayDays: number | null;
  delayBasis: "publication" | "cutoff" | "unknown";
  estimatedPublicationDate?: boolean;
};
export type FundamentalRecord = {
  filed: string;
  roe: number | null;
  grossMargin: number | null;
  leverage: number | null;
  revGrowth: number | null;
  source?: string;
  publicationEstimated?: boolean;
  periodEnd?: string;
};

const INDEX_FILES: Record<string, string> = {
  "S&P 500": "sp-500",
  "Russell 3000": "russell-3000",
  "Nasdaq 100": "nasdaq-100",
  "EuroStoxx 50": "eurostoxx-50",
  "STOXX Europe 600": "stoxx-europe-600",
  "Ibex 35": "ibex-35",
  "Emergentes": "emerging-markets",
};
const SEC_FUND_CONFIG: Record<string, { cik: string; seriesName: string; seriesId?: string }> = {
  // Series IDs EDGAR oficiales: identificar cada ETF sin depender del nombre renderizado.
  "Russell 3000": { cik: "0001100663", seriesName: "iShares Russell 3000 ETF", seriesId: "S000004341" },
  "Emergentes": { cik: "0000930667", seriesName: "iShares MSCI Emerging Markets ETF", seriesId: "S000004266" },
};

export function parseIsharesCutoffDate(csv: string): string | null {
  const line = csv.split(/\r?\n/).slice(0, 30)
    .find((item) => /Fund Holdings as of/i.test(item));
  if (!line) return null;
  // Formato del CSV oficial: Fund Holdings as of,"Sep 21, 2026".
  const value = line.split(",").slice(1).join(",").replace(/^[\s"]+|[\s"]+$/g, "");
  const parsed = new Date(value + " UTC");
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString().slice(0, 10) : null;
}

function parseIsharesDate(value: string): string | null {
  const clean = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  const parsed = new Date(clean);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString().slice(0, 10) : null;
}

/** Lee la hoja Holdings del workbook oficial SpreadsheetML publicado por BlackRock. */
export function parseIsharesHoldingsWorkbook(xml: string): { stocks: ConstituentRecord[]; cutoffDate: string | null } {
  const worksheet = [...xml.matchAll(/<ss:Worksheet\b([^>]*)>([\s\S]*?)<\/ss:Worksheet>/gi)]
    .find((match) => /\bss:Name="Holdings"/i.test(match[1] ?? ""));
  if (!worksheet) throw new Error("BlackRock workbook: falta la hoja Holdings");
  const rows = [...(worksheet[2] ?? "").matchAll(/<ss:Row\b[^>]*>([\s\S]*?)<\/ss:Row>/gi)]
    .map((row) => [...(row[1] ?? "").matchAll(/<ss:Data\b[^>]*>([\s\S]*?)<\/ss:Data>/gi)]
      .map((cell) => decodeXml((cell[1] ?? "").replace(/<[^>]+>/g, "").trim())))
    .filter((row) => row.some(Boolean));
  const headerIndex = rows.findIndex((row) => row.some((cell) => /^ticker$/i.test(cell.trim())));
  if (headerIndex < 0) throw new Error("BlackRock workbook: falta la columna Ticker");
  const header = (rows[headerIndex] ?? []).map((value) => value.trim().toLowerCase());
  const tickerCol = header.indexOf("ticker");
  const nameCol = header.indexOf("name");
  const sectorCol = header.indexOf("sector");
  const assetClassCol = header.indexOf("asset class");
  const asOfCol = header.indexOf("as of date");
  if (nameCol < 0 || assetClassCol < 0) throw new Error("BlackRock workbook: faltan Name o Asset Class");
  const equities = rows.slice(headerIndex + 1).map((row) => ({
    symbol: (row[tickerCol] ?? "").trim().toUpperCase(),
    name: (row[nameCol] ?? "").trim(),
    sector: sectorCol < 0 ? "" : (row[sectorCol] ?? "").trim(),
    assetClass: (row[assetClassCol] ?? "").trim().toLowerCase(),
    asOfDate: asOfCol < 0 ? "" : (row[asOfCol] ?? "").trim(),
  })).filter((row) =>
    row.assetClass === "equity"
    && /^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(row.symbol)
    && row.name.length > 0,
  );
  const stocks = [...new Map(equities.map(({ assetClass: _assetClass, asOfDate: _asOfDate, ...record }) =>
    [record.symbol, record])).values()];
  const rowCutoff = asOfCol < 0 ? null
    : rows.slice(headerIndex + 1).map((row) => parseIsharesDate((row[asOfCol] ?? "").trim()))
      .find((date): date is string => date !== null) ?? null;
  // Algunas versiones del workbook no rellenan As Of Date por fila, pero sí
  // publican la fecha de cartera en el propio XML (DateTime o texto visible).
  const embeddedDates = [...xml.matchAll(/(20\d{2}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?)?|[A-Z][a-z]{2,8}\s+\d{1,2},?\s+20\d{2})/g)]
    .map((match) => parseIsharesDate(match[1] ?? ""))
    .filter((date): date is string => date !== null)
    .sort();
  const cutoffDate = rowCutoff ?? embeddedDates.at(-1) ?? null;
  return { stocks, cutoffDate };
}

export function delayDays(from: string | null, to = new Date()): number | null {
  if (!from || !/^\d{4}-\d{2}-\d{2}$/.test(from)) return null;
  const date = new Date(from + "T00:00:00Z");
  if (!Number.isFinite(date.getTime())) return null;
  return Math.max(0, Math.floor((Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate()) - date.getTime()) / 86400000));
}

export function buildProviderMetadata(provider: string, cutoffDate: string | null, publicationDate: string | null, now = new Date()): ProviderMetadata {
  return {
    provider,
    cutoffDate,
    publicationDate,
    // La antigüedad operativa se mide desde que el dato fue publicado,
    // no desde el cierre contable o la fecha de corte del fondo.
    delayDays: delayDays(publicationDate ?? cutoffDate, now),
    delayBasis: publicationDate ? "publication" : cutoffDate ? "cutoff" : "unknown",
  };
}

export async function withFallback<T>(
  providers: { name: string; load: () => Promise<T> }[],
  validate: (value: T) => boolean,
): Promise<{ value: T; provider: string }> {
  const errors: string[] = [];
  for (const provider of providers) {
    try {
      const value = await provider.load();
      if (!validate(value)) throw new Error("el proveedor no devolvió datos suficientes");
      return { value, provider: provider.name };
    } catch (error) {
      errors.push(provider.name + ": " + (error instanceof Error ? error.message : String(error)));
    }
  }
  throw new Error("Ningún proveedor pudo cargar la composición. " + errors.join(" | "));
}

export type PersistentConstituentCacheResult<T> = {
  value: T; cacheUsed: boolean; cacheAgeDays: number | null;
  cacheSavedAt: string | null; fallbackError: string | null;
};

/** Persiste solo composiciones completas y válidas; usa la última ante fallos. */
export async function withPersistentConstituentCache<T extends {
  stocks: ConstituentRecord[]; provider: string;
  cutoffDate: string | null; publicationDate: string | null;
}>(
  index: string, load: () => Promise<T>, minimum = minimumConstituentCount(index),
  cacheDir = resolve(process.cwd(), "data", "cache"), now = new Date(),
): Promise<PersistentConstituentCacheResult<T>> {
  const slug = INDEX_FILES[index];
  if (!slug) throw new Error("No hay identificador de caché para " + index);
  const cachePath = join(cacheDir, "index-" + slug + ".json");
  const valid = (value: unknown): value is {
    version: 1; index: string; stocks: ConstituentRecord[]; provider: string;
    cutoffDate: string | null; publicationDate: string | null; savedAt: string;
  } => {
    if (!value || typeof value !== "object") return false;
    const item = value as Record<string, unknown>;
    return item.version === 1 && item.index === index
      && typeof item.provider === "string" && item.provider.length > 0
      && Array.isArray(item.stocks) && item.stocks.length >= minimum
      && item.stocks.every((stock) => !!stock && typeof stock.symbol === "string"
        && /^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(stock.symbol)
        && typeof stock.name === "string" && typeof stock.sector === "string")
      && (item.cutoffDate === null || typeof item.cutoffDate === "string")
      && (item.publicationDate === null || typeof item.publicationDate === "string")
      && typeof item.savedAt === "string" && Number.isFinite(Date.parse(item.savedAt));
  };
  let failure: string;
  try {
    const value = await load();
    if (!value || !Array.isArray(value.stocks) || value.stocks.length < minimum)
      throw new Error("cobertura insuficiente: " + (value?.stocks?.length ?? 0) + " constituyentes; mínimo " + minimum);
    const savedAt = now.toISOString();
    const payload = { version: 1 as const, index, stocks: value.stocks, provider: value.provider,
      cutoffDate: value.cutoffDate, publicationDate: value.publicationDate, savedAt };
    await mkdir(cacheDir, { recursive: true });
    const temporaryPath = cachePath + "." + process.pid + ".tmp";
    await writeFile(temporaryPath, JSON.stringify(payload), "utf8");
    await rename(temporaryPath, cachePath);
    return { value, cacheUsed: false, cacheAgeDays: null, cacheSavedAt: savedAt, fallbackError: null };
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  }
  try {
    const cached = JSON.parse(await readFile(cachePath, "utf8")) as unknown;
    if (!valid(cached)) throw new Error("caché ausente, dañada o con cobertura insuficiente");
    const value = { stocks: cached.stocks, provider: cached.provider,
      cutoffDate: cached.cutoffDate, publicationDate: cached.publicationDate } as T;
    return { value, cacheUsed: true,
      cacheAgeDays: delayDays(cached.savedAt.slice(0, 10), now),
      cacheSavedAt: cached.savedAt, fallbackError: failure };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(failure + "; no se pudo usar la caché persistente de " + index + ": " + detail);
  }
}

export function filterPointInTime<T extends { filed: string }>(points: T[], asOf: string): T[] {
  return points.filter((point) => /^\d{4}-\d{2}-\d{2}$/.test(point.filed) && point.filed <= asOf)
    .sort((a, b) => a.filed.localeCompare(b.filed));
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] ?? "";
    if (ch === '"' && quoted && text[i + 1] === '"') { cell += '"'; i++; }
    else if (ch === '"') quoted = !quoted;
    else if (ch === "," && !quoted) { row.push(cell.trim()); cell = ""; }
    else if ((ch === "\n" || ch === "\r") && !quoted) {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell.trim()); cell = "";
      if (row.some(Boolean)) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

function zipEntries(buffer: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  let eocd = -1;
  for (let i = Math.max(0, buffer.length - 65557); i <= buffer.length - 22; i++) {
    if (buffer.readUInt32LE(i) === 0x06054b50) eocd = i;
  }
  if (eocd < 0) throw new Error("XLSX inválido: no se encuentra el directorio ZIP");
  const count = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error("XLSX inválido: entrada ZIP dañada");
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString("utf8", offset + 46, offset + 46 + nameLength);
    const localName = buffer.readUInt16LE(localOffset + 26);
    const localExtra = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localName + localExtra;
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
    if (method === 0) entries.set(name, Buffer.from(compressed));
    else if (method === 8) entries.set(name, inflateRawSync(compressed));
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function columnIndex(reference: string): number {
  const letters = (reference.match(/^[A-Z]+/i)?.[0] ?? "").toUpperCase();
  let value = 0;
  for (const letter of letters) value = value * 26 + letter.charCodeAt(0) - 64;
  return value - 1;
}

function parseXlsx(buffer: Buffer): string[][] {
  const entries = zipEntries(buffer);
  const sheet = entries.get("xl/worksheets/sheet1.xml");
  if (!sheet) throw new Error("XLSX sin primera hoja legible");
  const sharedXml = entries.get("xl/sharedStrings.xml")?.toString("utf8") ?? "";
  const shared = [...sharedXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)]
    .map((match) => [...(match[1] ?? "").matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)]
      .map((part) => decodeXml(part[1] ?? "")).join(""));
  const xml = sheet.toString("utf8");
  const rows: string[][] = [];
  for (const rowMatch of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells: string[] = [];
    for (const cellMatch of (rowMatch[1] ?? "").matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
      const attrs = cellMatch[1] ?? "", body = cellMatch[2] ?? "";
      const ref = attrs.match(/\br="([A-Z]+\d+)"/i)?.[1] ?? "";
      const type = attrs.match(/\bt="([^"]+)"/)?.[1] ?? "";
      const raw = body.match(/<v>([\s\S]*?)<\/v>/)?.[1] ??
        [...body.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => decodeXml(m[1] ?? "")).join("");
      const value = type === "s" ? shared[Number(raw)] ?? "" : decodeXml(raw);
      cells[columnIndex(ref)] = value;
    }
    rows.push(cells.map((v) => v ?? ""));
  }
  return rows;
}

function decodeXml(value: string): string {
  return value.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'");
}

function recordsFromRows(rows: string[][]): ConstituentRecord[] {
  const headerIndex = rows.findIndex((row) => row.some((cell) => /^(ticker|symbol|ticker symbol)$/i.test(cell.trim())));
  if (headerIndex < 0) throw new Error("CSV/XLSX: falta columna Ticker o Symbol");
  const header = (rows[headerIndex] ?? []).map((v) => v.trim().toLowerCase());
  const tickerCol = header.findIndex((v) => ["ticker", "symbol", "ticker symbol"].includes(v));
  const nameCol = header.findIndex((v) => ["name", "company", "company name", "issuer"].includes(v));
  const sectorCol = header.findIndex((v) => v === "sector" || v === "gics sector");
  return rows.slice(headerIndex + 1).map((row) => ({
    symbol: (row[tickerCol] ?? "").trim().toUpperCase(),
    name: (row[nameCol] ?? row[tickerCol] ?? "").trim(),
    sector: (row[sectorCol] ?? "").trim(),
  })).filter((row) => /^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(row.symbol));
}

export async function loadLocalConstituents(index: string): Promise<{ stocks: ConstituentRecord[]; cutoffDate: string | null }> {
  const slug = INDEX_FILES[index];
  if (!slug) throw new Error("No hay archivo local configurado para " + index);
  const dir = resolve(process.cwd(), "data", "index-constituents");
  for (const extension of [".csv", ".xlsx"]) {
    const path = join(dir, slug + extension);
    if (!existsSync(path)) continue;
    const buffer = await readFile(path);
    const rows = extension === ".csv" ? parseCsv(buffer.toString("utf8")) : parseXlsx(buffer);
    const headerIndex = rows.findIndex((row) => row.some((cell) => /^(ticker|symbol|ticker symbol)$/i.test(cell.trim())));
    const header = (rows[headerIndex] ?? []).map((value) => value.trim().toLowerCase());
    const dateColumn = header.findIndex((value) => ["as_of", "as of", "cutoff_date", "date"].includes(value));
    const dates = dateColumn < 0 ? [] : rows.slice(headerIndex + 1).map((row) => row[dateColumn] ?? "")
      .filter((value) => /^\d{4}-\d{2}-\d{2}$/.test(value));
    return { stocks: recordsFromRows(rows), cutoffDate: dates.sort().at(-1) ?? null };
  }
  throw new Error("No existe data/index-constituents/" + slug + ".csv ni .xlsx");
}

function xmlValue(xml: string, tag: string): string | null {
  const match = xml.match(new RegExp("<(?:[A-Za-z0-9_-]+:)?" + tag + "(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[A-Za-z0-9_-]+:)?" + tag + ">", "i"));
  return match?.[1] ? decodeXml(match[1].replace(/<[^>]+>/g, "").trim()) : null;
}

export function parseNportXml(xml: string): ConstituentRecord[] {
  const holdings: ConstituentRecord[] = [];
  for (const match of xml.matchAll(/<(?:[A-Za-z0-9_-]+:)?invstOrSec\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_-]+:)?invstOrSec>/gi)) {
    const block = match[1] ?? "";
    // Los derivados pueden incluir el ticker del subyacente dentro de
    // derivativeInfo; no deben convertirse en constituyentes del índice.
    if (/<(?:[A-Za-z0-9_-]+:)?derivativeInfo\b/i.test(block)) continue;
    const nameValue = xmlValue(block, "name") ?? "";
    const title = xmlValue(block, "title") ?? "";
    const name = !nameValue || nameValue.toUpperCase() === "N/A" ? title : nameValue;
    const identifiers = block.match(/<(?:[A-Za-z0-9_-]+:)?identifiers\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_-]+:)?identifiers>/i)?.[1] ?? block;
    // En el XML SEC real el ticker suele ser un elemento vacío con atributo
    // value: <ticker value="FIX"/>. Puede haber varios, así que se elige el
    // primer símbolo simple y se ignoran contratos/opciones con texto complejo.
    const tickerAttributes = [...identifiers.matchAll(/<(?:[A-Za-z0-9_-]+:)?ticker\b[^>]*\bvalue="([^"]+)"/gi)]
      .map((item) => item[1] ?? "");
    let ticker = tickerAttributes.find((value) => /^[A-Z][A-Z0-9.-]{0,14}$/i.test(value)) ?? "";
    const tickerText = xmlValue(identifiers, "ticker") ?? "";
    if (!ticker && /^[A-Z][A-Z0-9.-]{0,14}$/i.test(tickerText)) ticker = tickerText;
    const otherMatches = [...identifiers.matchAll(/<(?:[A-Za-z0-9_-]+:)?other\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:[A-Za-z0-9_-]+:)?other>)/gi)];
    for (const other of otherMatches) {
      if (ticker) break;
      const attrs = other[1] ?? "";
      const body = other[2] ?? "";
      const type = xmlValue(body, "otherIdType")
        ?? attrs.match(/\botherDesc="([^"]+)"/i)?.[1]
        ?? "";
      const value = xmlValue(body, "otherId")
        ?? attrs.match(/\bvalue="([^"]+)"/i)?.[1]
        ?? "";
      if (/ticker|trading symbol/i.test(type) && /^[A-Z][A-Z0-9.-]{0,14}$/i.test(value)) {
        ticker = value;
      }
    }
    if (ticker) holdings.push({ symbol: ticker.toUpperCase().replace(/\.([A-Z])$/, "-$1"), name: name || ticker, sector: "" });
  }
  return [...new Map(holdings.map((item) => [item.symbol, item])).values()];
}
export function secRequestHeaders(requireConfigured = false): Record<string, string> {
  const configured = process.env.SEC_USER_AGENT?.trim();
  if (requireConfigured && !configured) {
    throw new Error("SEC_USER_AGENT es obligatorio para SEC N-PORT. Configura nombre de aplicación y correo de contacto.");
  }
  // Mantiene disponible Company Facts SEC en instalaciones antiguas sin
  // SEC_USER_AGENT; N-PORT sí exige la identificación explícita configurada.
  const userAgent = configured ?? "InversionQuant/1.0 (public financial research)";
  return { "user-agent": userAgent, accept: "application/json, application/xml, text/xml" };
}

export function nportXmlDocumentUrl(baseUrl: string, filingIndexHtml = ""): string {
  // SEC suele publicar el XML bajo xslFormNPORT-P_X01/primary_doc.xml,
  // no en la raíz del accession. La ruta debe obtenerse del índice oficial.
  const hrefs = [...filingIndexHtml.matchAll(/href\s*=\s*["']([^"']*primary_doc\.xml(?:\?[^"']*)?)["']/gi)];
  for (const match of hrefs) {
    const href = (match[1] ?? "").replace(/&amp;/g, "&");
    try {
      const url = new URL(href, baseUrl.replace(/\/$/, "") + "/");
      if (url.hostname === "www.sec.gov"
        && url.pathname.includes("/Archives/edgar/data/")
        && /\/primary_doc\.xml$/i.test(url.pathname)) return url.toString();
    } catch { /* prueba el siguiente enlace del índice */ }
  }
  // Compatibilidad con filings antiguos cuyo XML se encuentra en la raíz.
  return baseUrl.replace(/\/$/, "") + "/primary_doc.xml";
}

export function nportFilingMatchesSeries(indexHtml: string, seriesName: string, seriesId?: string): boolean {
  if (seriesId && indexHtml.includes(seriesId)) return true;
  const visibleText = indexHtml
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
  return visibleText.toLowerCase().includes(seriesName.toLowerCase());
}


export function isUsIndexMembership(indicesJson: string): boolean {
  try {
    const indices = JSON.parse(indicesJson) as unknown;
    if (!Array.isArray(indices)) return false;
    const usIndices = new Set(["S&P 500", "Russell 3000", "Nasdaq 100"]);
    return indices.some((index) => typeof index === "string" && usIndices.has(index));
  } catch {
    return false;
  }
}

export function minimumConstituentCount(index: string): number {
  if (index === "Russell 3000") return 2000;
  if (index === "Emergentes") return 450;
  return 20;
}

async function loadIsharesEmergingHoldings(minimum: number): Promise<{ stocks: ConstituentRecord[]; cutoffDate: string; filed: string; provider: string } | null> {
  const url = "https://www.blackrock.com/varnish-api/blk-one01-product-data/product-data/api/v1/get-fund-document?appType=PRODUCT_PAGE&appSubType=ISHARES&targetSite=us-ishares&locale=en_US&portfolioId=239637&component=fundDownload&userType=individual";
  const response = await fetch(url, {
    headers: {
      accept: "application/xml,text/xml,*/*",
      "user-agent": "Mozilla/5.0 (compatible; InversionQuant/1.0; research)",
    },
    signal: AbortSignal.timeout(25000),
  });
  if (!response.ok) throw new Error("BlackRock EEM workbook HTTP " + response.status);
  const xml = await response.text();
  const parsed = parseIsharesHoldingsWorkbook(xml);
  if (parsed.stocks.length < minimum) {
    throw new Error("BlackRock EEM workbook: " + parsed.stocks.length + " acciones válidas; mínimo " + minimum);
  }
  if (!parsed.cutoffDate) throw new Error("BlackRock EEM workbook: no declara fecha de corte");
  return { stocks: parsed.stocks, cutoffDate: parsed.cutoffDate, filed: parsed.cutoffDate, provider: "BlackRock/iShares (EEM holdings workbook)" };
}

async function secNport(index: string): Promise<{ stocks: ConstituentRecord[]; cutoffDate: string; filed: string; provider: string }> {
  const fundConfig = SEC_FUND_CONFIG[index];
  if (!fundConfig) throw new Error("SEC N-PORT no está configurado para " + index);
  const { cik, seriesName } = fundConfig;
  const minimum = minimumConstituentCount(index);
  // Emergentes consulta primero el workbook de BlackRock/iShares. Esta fuente
  // no depende de SEC_USER_AGENT ni de que el endpoint de submissions SEC responda.
  if (index === "Emergentes") {
    try {
      const result = await loadIsharesEmergingHoldings(minimum);
      if (result) return result;
    } catch (error) {
      console.warn("BlackRock EEM fallback:", error instanceof Error ? error.message : String(error));
    }
  }
  const cacheDir = resolve(process.cwd(), "data", "cache");
  const cachePath = join(cacheDir, "sec-nport-" + INDEX_FILES[index] + ".json");

  const headers = secRequestHeaders(true);
  const submissionsResponse = await fetch("https://data.sec.gov/submissions/CIK" + cik + ".json", {
    headers, signal: AbortSignal.timeout(15000),
  });
  if (!submissionsResponse.ok) {
    if (submissionsResponse.status === 403) {
      throw new Error("SEC EDGAR HTTP 403 en submissions: acceso bloqueado por la SEC. Comprueba SEC_USER_AGENT (aplicación + contacto), respeta el límite de peticiones y revisa posibles bloqueos temporales por IP. No se debe interpretar este fallo como un universo vacío.");
    }
    throw new Error("SEC submissions HTTP " + submissionsResponse.status);
  }
  const submissions = await submissionsResponse.json() as { filings?: { recent?: Record<string, unknown[]> } };
  const recent = submissions.filings?.recent ?? {};
  const forms = (recent.form ?? []) as string[];
  const accessions = (recent.accessionNumber ?? []) as string[];
  const dates = (recent.filingDate ?? []) as string[];
  const reports = (recent.reportDate ?? []) as string[];
  const candidates = forms.map((form, i) => ({
    form, accession: accessions[i], filed: dates[i], report: reports[i],
  })).filter((entry) =>
    (entry.form === "NPORT-P" || entry.form === "NPORT-P/A")
    && typeof entry.accession === "string"
    && typeof entry.filed === "string"
    && typeof entry.report === "string"
    && /^\d{4}-\d{2}-\d{2}$/.test(entry.report),
  ).sort((a, b) =>
    String(b.report).localeCompare(String(a.report)) || String(b.filed).localeCompare(String(a.filed)),
  );
  // Respaldo verificable: filing oficial de EEM (iShares MSCI Emerging Markets ETF),
  // CIK 0000930667 / serie S000004266 / periodo 2026-08-31.
  // Se añade solo si el endpoint submissions no lo incluye en su ventana reciente.
  if (index === "Emergentes" && !candidates.some((entry) => entry.accession === "0001004726-26-010025")) {
    candidates.push({
      form: "NPORT-P",
      accession: "0001004726-26-010025",
      filed: "2026-10-23",
      report: "2026-08-31",
    });
  }
  if (!candidates.length) throw new Error("SEC submissions no contiene filings NPORT-P recientes para " + seriesName);

  // Los índices HTML completos son pesados y duplican peticiones. El endpoint
  // index-headers.html contiene SERIES-ID y los metadatos de presentación en
  // una respuesta pequeña; se consulta primero y solo se descarga el XML del
  // filing exacto. Se limita el ritmo a 8 peticiones/segundo (límite SEC: 10).
  let sec403 = false;
  const maxCandidates = Math.min(candidates.length, 1000);
  const batchSize = 8;
  for (let offset = 0; offset < maxCandidates; offset += batchSize) {
    const batch = candidates.slice(offset, offset + batchSize);
    const results = await Promise.all(batch.map(async (filing) => {
      try {
        const accession = String(filing.accession).replace(/-/g, "");
        const baseUrl = "https://www.sec.gov/Archives/edgar/data/" + Number(cik) + "/" + accession;
        const headerUrl = baseUrl + "/" + String(filing.accession) + "-index-headers.html";
        const headerResponse = await fetch(headerUrl, {
          headers, signal: AbortSignal.timeout(8000),
        });
        if (!headerResponse.ok) {
          if (headerResponse.status === 403) sec403 = true;
          return null;
        }
        const filingHeaders = await headerResponse.text();
        if (!nportFilingMatchesSeries(filingHeaders, seriesName, fundConfig.seriesId)) return null;

        // SEC publica primary_doc.xml tanto en la raíz como, en filings
        // recientes, bajo xslFormNPORT-P_X01. Probar ambas rutas evita depender
        // del HTML de presentación y mantiene compatibilidad histórica.
        const xmlUrls = [
          baseUrl + "/xslFormNPORT-P_X01/primary_doc.xml",
          baseUrl + "/primary_doc.xml",
        ];
        for (const xmlUrl of xmlUrls) {
          const response = await fetch(xmlUrl, {
            headers, signal: AbortSignal.timeout(15000),
          });
          if (!response.ok) {
            if (response.status === 403) sec403 = true;
            continue;
          }
          const xml = await response.text();
          const stocks = parseNportXml(xml);
          if (stocks.length < minimum) continue;
          return {
            stocks,
            cutoffDate: String(filing.report),
            filed: String(filing.filed),
            cachedAt: Date.now(),
            provider: "SEC N-PORT",
          };
        }
        return null;
      } catch {
        // Un filing inaccesible no impide revisar el siguiente.
        return null;
      }
    }));
    const result = results.find((item) => item !== null);
    if (result) {
      await mkdir(cacheDir, { recursive: true });
      await writeFile(cachePath, JSON.stringify(result), "utf8");
      return result;
    }
    // Si la SEC devuelve 403 en cualquier recurso de la tanda, repetir la
    // misma consulta sobre cientos de filings no puede recuperar el acceso.
    // Se abandona el proveedor rápidamente y el nivel superior activa su caché.
    if (sec403) break;
    if (offset + batchSize < maxCandidates) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  // Fuente alternativa oficial del emisor del ETF. El CSV de iShares expone
  // los tickers de las posiciones de renta variable, que pueden faltar en N-PORT
  // cuando la identificación se declara mediante ISIN/CUSIP.
  if (index === "Emergentes") {
    const url = "https://www.ishares.com/us/products/239637/ishares-msci-emerging-markets-etf/1467271812596.ajax?fileType=csv&fileName=EEM_holdings&dataType=fund";
    const response = await fetch(url, {
      headers: { accept: "text/csv,text/plain,*/*", "user-agent": "Mozilla/5.0 InversionQuant/1.0" },
      signal: AbortSignal.timeout(20000),
    });
    if (response.ok) {
      const csv = await response.text();
      const rows = parseCsv(csv);
      const headerIndex = rows.findIndex((row) =>
        row.some((cell) => /^ticker$/i.test(cell.trim()))
        && row.some((cell) => /^name$/i.test(cell.trim())),
      );
      if (headerIndex >= 0) {
        const header = (rows[headerIndex] ?? []).map((value) => value.trim().toLowerCase());
        const tickerCol = header.indexOf("ticker");
        const nameCol = header.indexOf("name");
        const sectorCol = header.indexOf("sector");
        const assetClassCol = header.indexOf("asset class");
        const stocks = [...new Map(rows.slice(headerIndex + 1).map((row) => ({
          symbol: (row[tickerCol] ?? "").trim().toUpperCase(),
          name: (row[nameCol] ?? "").trim(),
          sector: sectorCol < 0 ? "" : (row[sectorCol] ?? "").trim(),
          assetClass: assetClassCol < 0 ? "equity" : (row[assetClassCol] ?? "").trim().toLowerCase(),
        })).filter((row) =>
          row.assetClass === "equity"
          && /^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(row.symbol)
          && row.name.length > 0,
        ).map(({ assetClass: _assetClass, ...record }) => [record.symbol, record]))].map(([, record]) => record);
        const cutoffDate = parseIsharesCutoffDate(csv);
        if (stocks.length >= minimum && cutoffDate) {
          const result = { stocks, cutoffDate, filed: cutoffDate, cachedAt: Date.now(), provider: "iShares CSV" };
          await mkdir(cacheDir, { recursive: true });
          await writeFile(cachePath, JSON.stringify(result), "utf8");
          return result;
        }
      }
    }
  }
  if (sec403) {
    throw new Error("SEC EDGAR HTTP 403 al consultar encabezados o XML de N-PORT. El acceso fue bloqueado; revisa SEC_USER_AGENT, reduce la concurrencia y espera si existe un bloqueo temporal de IP. No se ha descargado ni validado ningún universo SEC. Se continúa con el fallback de archivo local.");
  }
  throw new Error("SEC N-PORT: no se encontró un filing de " + seriesName
    + " con al menos " + minimum + " tickers explícitos entre los " + maxCandidates
    + " encabezados recientes revisados; se continúa con el fallback de archivo local.");
}
export async function loadSecNportConstituents(index: string): Promise<{ stocks: ConstituentRecord[]; cutoffDate: string; filed: string; provider: string }> {
  return secNport(index);
}

export function parseInlineXbrl(xml: string): Map<string, { end: string; value: number }[]> {
  const contexts = new Map<string, string>();
  // ESEF emplea habitualmente prefijos xbrli:/xbrldi:. Los contextos
  // dimensionales (segment/scenario) se excluyen para no mezclar segmentos
  // de negocio con estados financieros consolidados.
  for (const match of xml.matchAll(/<(?:[A-Za-z0-9_-]+:)?context\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_-]+:)?context>/gi)) {
    const body = match[2] ?? "";
    if (/<(?:[A-Za-z0-9_-]+:)?(?:explicitMember|typedMember)\b/i.test(body)) continue;
    const end = body.match(/<(?:[A-Za-z0-9_-]+:)?(?:endDate|instant)>(\d{4}-\d{2}-\d{2})<\/(?:[A-Za-z0-9_-]+:)?(?:endDate|instant)>/i)?.[1];
    if (end) contexts.set(match[1] ?? "", end);
  }
  const facts = new Map<string, { end: string; value: number }[]>();
  for (const match of xml.matchAll(/<(?:[A-Za-z0-9_-]+:)?nonfraction\b([^>]*)>([\s\S]*?)<\/(?:[A-Za-z0-9_-]+:)?nonfraction>/gi)) {
    const attrs = match[1] ?? "", context = attrs.match(/\bcontextRef="([^"]+)"/)?.[1] ?? "";
    const name = attrs.match(/\bname="([^"]+)"/)?.[1]?.split(":").pop() ?? "";
    const end = contexts.get(context);
    const raw = decodeXml((match[2] ?? "").replace(/<[^>]+>/g, "").trim()).replace(/[\s,\u00a0]/g, "");
    const value = Number(raw);
    if (!name || !end || !Number.isFinite(value)) continue;
    const scale = Number(attrs.match(/\bscale="(-?\d+)"/)?.[1] ?? 0);
    const sign = attrs.match(/\bsign="(-)"/)?.[1] ? -1 : 1;
    const list = facts.get(name) ?? [];
    list.push({ end, value: sign * value * Math.pow(10, scale) });
    facts.set(name, list);
  }
  return facts;
}

function firstFact(facts: Map<string, { end: string; value: number }[]>, names: string[], end: string): number | null {
  for (const name of names) {
    const point = (facts.get(name) ?? []).filter((item) => item.end === end).at(-1);
    if (point) return point.value;
  }
  return null;
}

type DetailedInlineFact = { end: string; value: number; durationDays: number | null; instant: boolean };
function parseInlineXbrlDetailed(xml: string, expectedEntity?: string): Map<string, DetailedInlineFact[]> {
  const contexts = new Map<string, { end: string; durationDays: number | null; instant: boolean }>();
  const norm = (v: string) => /^\d+$/.test(v) ? v.replace(/^0+(?=\d)/, "") : v.toUpperCase();
  for (const m of xml.matchAll(/<(?:[A-Za-z0-9_-]+:)?context\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_-]+:)?context>/gi)) {
    const body=m[2]??"";
    if (/<(?:[A-Za-z0-9_-]+:)?(?:explicitMember|typedMember)\b/i.test(body)) continue;
    const entity=body.match(/<(?:[A-Za-z0-9_-]+:)?identifier\b[^>]*>([^<]+)<\/(?:[A-Za-z0-9_-]+:)?identifier>/i)?.[1]?.trim()??"";
    if(expectedEntity&&norm(entity)!==norm(expectedEntity)) continue;
    const instant=body.match(/<(?:[A-Za-z0-9_-]+:)?instant>(\d{4}-\d{2}-\d{2})<\/(?:[A-Za-z0-9_-]+:)?instant>/i)?.[1];
    const start=body.match(/<(?:[A-Za-z0-9_-]+:)?startDate>(\d{4}-\d{2}-\d{2})<\/(?:[A-Za-z0-9_-]+:)?startDate>/i)?.[1];
    const end=instant??body.match(/<(?:[A-Za-z0-9_-]+:)?endDate>(\d{4}-\d{2}-\d{2})<\/(?:[A-Za-z0-9_-]+:)?endDate>/i)?.[1];
    if(!end) continue;
    const durationDays=start?Math.round((Date.parse(end+"T00:00:00Z")-Date.parse(start+"T00:00:00Z"))/86400000):null;
    contexts.set(m[1]??"",{end,durationDays,instant:Boolean(instant)});
  }
  const facts=new Map<string,DetailedInlineFact[]>();
  for(const m of xml.matchAll(/<(?:[A-Za-z0-9_-]+:)?nonfraction\b([^>]*)>([\s\S]*?)<\/(?:[A-Za-z0-9_-]+:)?nonfraction>/gi)){
    const attrs=m[1]??"",ctx=contexts.get(attrs.match(/\bcontextRef="([^"]+)"/)?.[1]??"");
    if(!ctx) continue;
    const name=attrs.match(/\bname="([^"]+)"/)?.[1]?.split(":").pop()??"";
    const raw=decodeXml((m[2]??"").replace(/<[^>]+>/g,"").trim()).replace(/[\s,\u00a0]/g,"").replace(/[−–]/g,"-");
    const numeric=Number(raw); if(!name||!Number.isFinite(numeric)) continue;
    const scale=Number(attrs.match(/\bscale="(-?\d+)"/)?.[1]??0), sign=attrs.match(/\bsign="(-)"/)?.[1]?-1:1;
    const list=facts.get(name)??[]; list.push({...ctx,value:sign*numeric*Math.pow(10,scale)}); facts.set(name,list);
  }
  return facts;
}
function firstDetailedFact(facts:Map<string,DetailedInlineFact[]>,names:string[],end:string,kind:"duration"|"instant"):number|null{
  for(const name of names){const xs=(facts.get(name)??[]).filter(x=>x.end===end&&(kind==="instant"?x.instant:x.durationDays!=null&&x.durationDays>=300&&x.durationDays<=400));if(xs.length)return xs.sort((a,b)=>(b.durationDays??0)-(a.durationDays??0))[0]?.value??null;}
  return null;
}
export function parseInlineXbrlFundamentals(xml:string,publishedAt:string|null,source="ESEF report package",expectedEntity?:string):FundamentalRecord[]{
  const facts=parseInlineXbrlDetailed(xml,expectedEntity);
  const names={revenue:["Revenue","RevenueFromContractsWithCustomers","RevenueFromContractWithCustomerExcludingAssessedTax","Turnover"],netIncome:["ProfitLoss","ProfitLossFromContinuingOperations","ProfitLossAttributableToOwnersOfParent","NetIncomeLoss"],equity:["Equity","EquityAttributableToOwnersOfParent","EquityIncludingPortionAttributableToNoncontrollingInterests","StockholdersEquity"],grossProfit:["GrossProfit","GrossProfitLoss"]};
  const ends=[...new Set([...facts.values()].flat().filter(x=>x.durationDays!=null&&x.durationDays>=300&&x.durationDays<=400).map(x=>x.end))].sort();
  const out:FundamentalRecord[]=[]; const lag=Math.max(1,Number(process.env.FUNDAMENTALS_UNKNOWN_PUBLICATION_LAG_DAYS??180)||180);
  for(const end of ends){
    const revenue=firstDetailedFact(facts,names.revenue,end,"duration"), net=firstDetailedFact(facts,names.netIncome,end,"duration"), equity=firstDetailedFact(facts,names.equity,end,"instant"), gross=firstDetailedFact(facts,names.grossProfit,end,"duration");
    const liab=firstDetailedFact(facts,["Liabilities"],end,"instant"), curr=firstDetailedFact(facts,["LiabilitiesCurrent"],end,"instant"), noncurr=firstDetailedFact(facts,["LiabilitiesNoncurrent"],end,"instant");
    const assets=firstDetailedFact(facts,["Assets"],end,"instant");
    // Algunos emisores ESEF no etiquetan un hecho consolidado directo de
    // pasivos. En ese caso se deriva por la identidad IFRS: pasivos = activos - patrimonio.
    const liabilities=liab??(curr!=null&&noncurr!=null?curr+noncurr:
      assets!=null&&equity!=null?assets-equity:null);
    if(revenue==null&&net==null) continue;
    const filed=publishedAt??new Date(Date.parse(end+"T00:00:00Z")+lag*86400000).toISOString().slice(0,10);
    const prev=ends.filter(x=>x<end).map(x=>firstDetailedFact(facts,names.revenue,x,"duration")).filter((x):x is number=>x!=null).at(-1);
    out.push({filed,periodEnd:end,source,publicationEstimated:publishedAt==null,roe:net!=null&&equity!=null&&equity!==0?net/Math.abs(equity):null,grossMargin:gross!=null&&revenue!=null&&revenue!==0?gross/revenue:null,leverage:liabilities!=null&&equity!=null&&equity!==0?liabilities/Math.abs(equity):null,revGrowth:revenue!=null&&prev!=null&&prev!==0?revenue/prev-1:null});
  }
  if(expectedEntity&&facts.size===0) throw new Error("iXBRL: no hay hechos consolidados para entidad "+expectedEntity);
  return out.sort((x,y)=>x.periodEnd!.localeCompare(y.periodEnd!));
}

/**
 * Descarga y extrae un XBRL Report Package ESEF original (.zip).
 * La URL debe proceder de una fuente oficial del emisor/OAM configurada por el operador.
 */
export async function loadEsefReportPackage(
  packageUrl: string, lei: string, publishedAt: string | null = null,
): Promise<FundamentalRecord[]> {
  const url = new URL(packageUrl);
  if (url.protocol !== "https:" || url.username || url.password)
    throw new Error("ESEF package URL: se exige HTTPS sin credenciales embebidas");
  const response = await fetch(url, {
    signal: AbortSignal.timeout(90000),
    headers: {
      accept: "application/zip, application/octet-stream, */*",
      "user-agent": "Mozilla/5.0 (compatible; InversionQuant/1.0; +https://github.com/magno000/Inversion-quant-con-Machine-Learning)",
      referer: "https://www.investor.asml.com/annual-reports/2025/downloads",
    },
  });
  if (!response.ok) throw new Error("ESEF report package HTTP " + response.status + " (" + url.hostname + ")");
  const declaredLength = Number(response.headers.get("content-length") ?? 0);
  if (declaredLength > 100 * 1024 * 1024) throw new Error("ESEF report package supera el límite de 100 MB");
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > 100 * 1024 * 1024) throw new Error("ESEF report package supera el límite de 100 MB");
  const entries = zipEntries(bytes);
  const reports = [...entries.entries()]
    .filter(([name, content]) => /\.(?:xhtml|html)$/i.test(name)
      && /<(?:[A-Za-z0-9_-]+:)?nonfraction\b/i.test(content.toString("utf8")));
  if (!reports.length) throw new Error("ESEF report package no contiene un informe XHTML Inline XBRL");
  const points: FundamentalRecord[] = [];
  for (const [name, content] of reports) {
    const xml = content.toString("utf8");
    // La identidad del emisor debe estar presente en el informe y coincidir con el LEI solicitado.
    const identifiers = [...xml.matchAll(/<(?:[A-Za-z0-9_-]+:)?identifier\b[^>]*>([^<]+)<\/(?:[A-Za-z0-9_-]+:)?identifier>/gi)]
      .map((match) => (match[1] ?? "").trim().toUpperCase());
    if (!identifiers.includes(lei.toUpperCase()))
      throw new Error("ESEF package " + name + ": LEI del informe no coincide con " + lei);
    points.push(...parseInlineXbrlFundamentals(xml, publishedAt, "ESEF report package (" + url.hostname + ")", lei));
  }
  const unique = [...new Map(points.map((point) => [point.periodEnd + ":" + point.filed, point])).values()]
    .sort((a, b) => a.periodEnd!.localeCompare(b.periodEnd!));
  if (!unique.length || !unique.some((point) => point.roe != null || point.grossMargin != null || point.leverage != null || point.revGrowth != null))
    throw new Error("ESEF package no produjo ratios financieros consolidados para LEI " + lei);
  return unique;
}

/**
 * Descarga el XHTML Inline XBRL original de un filing ESEF.
 * Se usa cuando el OAM publica un .xbri no transportable desde CI pero el
 * mismo documento original está disponible en el repositorio de filings.
 */
export async function loadEsefReportDocument(
  documentUrl: string, lei: string, publishedAt: string | null = null,
): Promise<FundamentalRecord[]> {
  const url = new URL(documentUrl);
  if (url.protocol !== "https:" || url.hostname !== "filings.xbrl.org" || url.username || url.password)
    throw new Error("ESEF document URL: se exige HTTPS en filings.xbrl.org");
  const response = await fetch(url, {
    signal: AbortSignal.timeout(90000),
    headers: {
      accept: "application/xhtml+xml, text/html;q=0.9, */*;q=0.8",
      "user-agent": "Mozilla/5.0 (compatible; InversionQuant/1.0; +https://github.com/magno000/Inversion-quant-con-Machine-Learning)",
    },
  });
  if (!response.ok) throw new Error("ESEF original XHTML HTTP " + response.status);
  const declaredLength = Number(response.headers.get("content-length") ?? 0);
  if (declaredLength > 100 * 1024 * 1024) throw new Error("ESEF original XHTML supera el límite de 100 MB");
  const xml = await response.text();
  if (Buffer.byteLength(xml, "utf8") > 100 * 1024 * 1024) throw new Error("ESEF original XHTML supera el límite de 100 MB");
  if (!/<(?:[A-Za-z0-9_-]+:)?nonfraction\b/i.test(xml))
    throw new Error("ESEF original XHTML no contiene hechos Inline XBRL");
  const identifiers = [...xml.matchAll(/<(?:[A-Za-z0-9_-]+:)?identifier\b[^>]*>([^<]+)<\/(?:[A-Za-z0-9_-]+:)?identifier>/gi)]
    .map((match) => (match[1] ?? "").trim().toUpperCase());
  if (!identifiers.includes(lei.toUpperCase()))
    throw new Error("ESEF original XHTML: LEI del informe no coincide con " + lei);
  const points = parseInlineXbrlFundamentals(xml, publishedAt, "ESEF original XHTML (filings.xbrl.org)", lei);
  if (!points.length || !points.some((point) => point.roe != null || point.grossMargin != null || point.leverage != null || point.revGrowth != null))
    throw new Error("ESEF original XHTML no produjo ratios consolidados para LEI " + lei);
  return points;
}

/**
 * Descarga el archivo .xbri original desde el registro oficial AFM.
 * Resuelve primero la ficha del registro para obtener el enlace efímero real,
 * conserva cookies y Referer, y valida ZIP, XHTML iXBRL y LEI.
 */
export async function loadAfmEsefReportPackage(
  detailUrl: string, lei: string, publishedAt: string | null = null,
): Promise<FundamentalRecord[]> {
  const detail = new URL(detailUrl);
  if (detail.protocol !== "https:" || detail.hostname !== "www.afm.nl"
      || !detail.pathname.endsWith("/details") || detail.searchParams.get("id") !== "A2510-03564")
    throw new Error("AFM detail URL no corresponde al filing ASML autorizado");
  const userAgent = "Mozilla/5.0 (compatible; InversionQuant/1.0; +https://github.com/magno000/Inversion-quant-con-Machine-Learning)";
  const detailResponse = await fetch(detail, {
    signal: AbortSignal.timeout(30000),
    headers: { accept: "text/html", "user-agent": userAgent },
  });
  if (!detailResponse.ok) throw new Error("AFM detail HTTP " + detailResponse.status);
  const html = await detailResponse.text();
  const anchors = [...html.matchAll(/<a\b([^>]*?)href=["']([^"']*downloadregisterfile\.aspx[^"']*)["']([^>]*)>([\s\S]*?)<\/a>/gi)];
  const selected = anchors.find((match) => /asml-2025-12-31-1-en-a2510-03564\.xbri/i.test(
    (match[4] ?? "").replace(/<[^>]+>/g, "") + " " + (match[2] ?? "")));
  if (!selected) throw new Error("AFM detail no expone el archivo original .xbri esperado");
  const href = (selected[2] ?? "").replace(/&amp;/g, "&");
  const packageUrl = new URL(href, detail);
  if (packageUrl.protocol !== "https:" || packageUrl.hostname !== "www.afm.nl"
      || packageUrl.pathname !== "/downloadregisterfile.aspx"
      || packageUrl.searchParams.get("type") !== "financiele-verslaggeving")
    throw new Error("AFM devolvió una URL de descarga no válida");
  const cookies = detailResponse.headers.get("set-cookie");
  const headers: Record<string, string> = {
    accept: "application/zip, application/octet-stream, */*",
    "user-agent": userAgent,
    referer: detail.href,
  };
  if (cookies) headers.cookie = cookies.split(/, (?=[^;]+=)/).map((part) => part.split(";")[0]).join("; ");
  const response = await fetch(packageUrl, { signal: AbortSignal.timeout(90000), headers });
  if (!response.ok) throw new Error("AFM original .xbri HTTP " + response.status);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > 100 * 1024 * 1024) throw new Error("AFM original .xbri supera 100 MB");
  if (bytes.length < 4 || bytes.readUInt32LE(0) !== 0x04034b50)
    throw new Error("AFM original .xbri no es ZIP (content-type=" + (response.headers.get("content-type") ?? "unknown")
      + ", bytes=" + bytes.length + ", magic=" + bytes.subarray(0, 16).toString("hex") + ")");
  const entries = zipEntries(bytes);
  const reports = [...entries.entries()].filter(([name, content]) =>
    /\.(?:xhtml|html)$/i.test(name) && /<(?:[A-Za-z0-9_-]+:)?nonfraction\b/i.test(content.toString("utf8")));
  if (!reports.length) throw new Error("AFM original .xbri no contiene XHTML Inline XBRL");
  const points: FundamentalRecord[] = [];
  for (const [name, content] of reports) {
    const xml = content.toString("utf8");
    const identifiers = [...xml.matchAll(/<(?:[A-Za-z0-9_-]+:)?identifier\b[^>]*>([^<]+)<\/(?:[A-Za-z0-9_-]+:)?identifier>/gi)]
      .map((match) => (match[1] ?? "").trim().toUpperCase());
    if (!identifiers.includes(lei.toUpperCase()))
      throw new Error("AFM .xbri " + name + ": LEI no coincide con " + lei);
    points.push(...parseInlineXbrlFundamentals(xml, publishedAt, "AFM original ESEF .xbri", lei));
  }
  const unique = [...new Map(points.map((point) => [point.periodEnd + ":" + point.filed, point])).values()]
    .sort((a, b) => a.periodEnd!.localeCompare(b.periodEnd!));
  if (!unique.length || !unique.some((point) => point.roe != null || point.grossMargin != null || point.leverage != null || point.revGrowth != null))
    throw new Error("AFM original .xbri no produjo ratios consolidados para LEI " + lei);
  return unique;
}

type XbrlJsonFact = {
  value?: string | number;
  dimensions?: Record<string, string>;
};
type XbrlJsonReport = { facts?: Record<string, XbrlJsonFact> };

function xbrlDate(value: string | undefined): string | null {
  const match = value?.match(/(\d{4}-\d{2}-\d{2})/);
  return match?.[1] ?? null;
}

function xbrlConceptLocalName(value: string | undefined): string {
  return (value ?? "").split(":").at(-1)?.replace(/[^A-Za-z0-9]/g, "").toLowerCase() ?? "";
}

/** Convierte un informe xBRL-JSON (OIM) en ratios consolidados anuales. */
export function parseXbrlJsonFundamentals(
  input: unknown, lei: string, publishedAt: string | null,
  source = "filings.xbrl.org ESEF",
): FundamentalRecord[] {
  if (!input || typeof input !== "object" || !("facts" in input))
    throw new Error("xBRL-JSON inválido: falta el objeto facts");
  const report = input as XbrlJsonReport;
  if (!report.facts || typeof report.facts !== "object")
    throw new Error("xBRL-JSON inválido: facts no es un objeto");
  const expectedLei = lei.toUpperCase();
  const facts: { concept: string; periodEnd: string; duration: boolean; days: number; value: number; unit: string }[] = [];
  for (const fact of Object.values(report.facts)) {
    const dims = fact?.dimensions;
    if (!dims || typeof dims !== "object") continue;
    // Solo hechos consolidados: se excluyen ejes/segmentos y otras dimensiones.
    if (Object.keys(dims).some((key) => !["concept", "entity", "period", "unit"].includes(key))) continue;
    const entity = (dims.entity ?? "").split(":").at(-1)?.toUpperCase();
    if (entity !== expectedLei) continue;
    const period = dims.period ?? "";
    const pieces = period.split("/");
    const rawEnd = xbrlDate(pieces.at(-1));
    if (!rawEnd) continue;
    const duration = pieces.length === 2;
    const startDate = duration ? xbrlDate(pieces[0]) : null;
    // En xBRL-JSON el extremo final de una duración es exclusivo;
    // el period_end del índice y los instantes de balance son inclusivos.
    const end = duration
      ? new Date(Date.parse(rawEnd + "T00:00:00Z") - 86400000).toISOString().slice(0, 10)
      : rawEnd;
    const days = startDate
      ? Math.round((Date.parse(rawEnd + "T00:00:00Z") - Date.parse(startDate + "T00:00:00Z")) / 86400000)
      : 0;
    // Solo duraciones anuales para PyG y hechos instantáneos para balance.
    if (duration && (days < 300 || days > 400)) continue;
    const value = Number(fact.value);
    if (!Number.isFinite(value)) continue;
    facts.push({
      concept: xbrlConceptLocalName(dims.concept),
      periodEnd: end, duration, days, value, unit: dims.unit ?? "",
    });
  }
  const concepts = {
    revenue: ["revenue", "revenuefromcontractswithcustomers", "revenuefromcontractwithcustomerexcludingassessedtax", "turnover"],
    netIncome: ["profitloss", "profitlossfromcontinuingoperations", "profitlossattributabletoownersofparent"],
    grossProfit: ["grossprofit", "grossprofitloss"],
    equity: ["equity", "equityattributabletoownersofparent", "equityincludingportionattributabletononcontrollinginterests"],
    liabilities: ["liabilities"],
    currentLiabilities: ["liabilitiescurrent"],
    nonCurrentLiabilities: ["liabilitiesnoncurrent"],
  };
  const pick = (periodEnd: string, names: string[], duration: boolean): number | null => {
    for (const name of names) {
      const match = facts.find((fact) => fact.periodEnd === periodEnd
        && fact.duration === duration && fact.concept === name
        && (!fact.unit || fact.unit.startsWith("iso4217:")));
      if (match) return match.value;
    }
    return null;
  };
  const periodEnds = [...new Set(facts.filter((fact) => fact.duration).map((fact) => fact.periodEnd))].sort();
  const lag = Math.max(1, Number(process.env.FUNDAMENTALS_UNKNOWN_PUBLICATION_LAG_DAYS ?? 180) || 180);
  const publication = xbrlDate(publishedAt ?? undefined);
  const result: FundamentalRecord[] = [];
  for (const periodEnd of periodEnds) {
    const revenue = pick(periodEnd, concepts.revenue, true);
    const netIncome = pick(periodEnd, concepts.netIncome, true);
    const grossProfit = pick(periodEnd, concepts.grossProfit, true);
    const equity = pick(periodEnd, concepts.equity, false);
    const directLiabilities = pick(periodEnd, concepts.liabilities, false);
    const currentLiabilities = pick(periodEnd, concepts.currentLiabilities, false);
    const nonCurrentLiabilities = pick(periodEnd, concepts.nonCurrentLiabilities, false);
    const liabilities = directLiabilities ?? (currentLiabilities != null && nonCurrentLiabilities != null
      ? currentLiabilities + nonCurrentLiabilities : null);
    if (revenue == null && netIncome == null) continue;
    const priorEnds = periodEnds.filter((candidate) => candidate < periodEnd);
    const previousRevenue = priorEnds.length
      ? pick(priorEnds.at(-1)!, concepts.revenue, true) : null;
    const filed = publication ?? new Date(Date.parse(periodEnd + "T00:00:00Z") + lag * 86400000).toISOString().slice(0, 10);
    result.push({
      filed, periodEnd, source, publicationEstimated: publication == null,
      roe: netIncome != null && equity != null && equity !== 0 ? netIncome / Math.abs(equity) : null,
      grossMargin: grossProfit != null && revenue != null && revenue !== 0 ? grossProfit / revenue : null,
      leverage: liabilities != null && equity != null && equity !== 0 ? liabilities / Math.abs(equity) : null,
      revGrowth: revenue != null && previousRevenue != null && previousRevenue !== 0 ? revenue / previousRevenue - 1 : null,
    });
  }
  return result.sort((a, b) => a.periodEnd!.localeCompare(b.periodEnd!));
}

async function loadLocalEsefFundamentals(lei: string): Promise<FundamentalRecord[]> {
  const base = resolve(process.cwd(), "data", "esef");
  const leiPath = join(base, lei);
  let reports: string[] = [];
  if (existsSync(leiPath) && (await stat(leiPath)).isDirectory()) {
    reports = (await readdir(leiPath)).filter((file) => /\.(xhtml|xml)$/i.test(file)).map((file) => join(leiPath, file));
  } else {
    reports = [join(base, lei + ".xhtml"), join(base, lei + ".xml")].filter(existsSync);
  }
  if (!reports.length) throw new Error("No hay informes ESEF locales para el LEI " + lei);
  const lag = Math.max(1, Number(process.env.FUNDAMENTALS_UNKNOWN_PUBLICATION_LAG_DAYS ?? 180) || 180);
  const points: FundamentalRecord[] = [];
  for (const xmlPath of reports.sort()) {
    const xml = await readFile(xmlPath, "utf8");
    const metadataCandidates = [
      join(dirname(xmlPath), basename(xmlPath) + ".meta.json"),
      join(dirname(xmlPath), basename(xmlPath).replace(/\.(xhtml|xml)$/i, ".meta.json")),
      join(base, lei + ".meta.json"),
    ];
    let publishedAt: string | null = null;
    for (const metadataPath of metadataCandidates) {
      try {
        const metadata = JSON.parse(await readFile(metadataPath, "utf8")) as { publishedAt?: string };
        if (metadata.publishedAt && /^\d{4}-\d{2}-\d{2}$/.test(metadata.publishedAt)) {
          publishedAt = metadata.publishedAt;
          break;
        }
      } catch { /* prueba el siguiente metadato */ }
    }
    const facts = parseInlineXbrl(xml);
    const revenueNames = ["Revenue", "RevenueFromContractsWithCustomers", "RevenueFromContractWithCustomerExcludingAssessedTax", "Turnover"];
    const netIncomeNames = ["ProfitLoss", "ProfitLossFromContinuingOperations"];
    const equityNames = ["Equity", "EquityAttributableToOwnersOfParent"];
    const ends = [...new Set([...facts.values()].flat().map((item) => item.end))].sort();
    for (const periodEnd of ends) {
      const revenue = firstFact(facts, revenueNames, periodEnd);
      const netIncome = firstFact(facts, netIncomeNames, periodEnd);
      const equity = firstFact(facts, equityNames, periodEnd);
      const gross = firstFact(facts, ["GrossProfit"], periodEnd);
      const liabilities = firstFact(facts, ["Liabilities"], periodEnd);
      if (revenue == null && netIncome == null) continue;
      const filed = publishedAt ?? new Date(Date.parse(periodEnd + "T00:00:00Z") + lag * 86400000).toISOString().slice(0, 10);
      const previousRevenue = ends.filter((value) => value < periodEnd)
        .map((value) => firstFact(facts, revenueNames, value)).filter((value): value is number => value != null).at(-1);
      points.push({
        filed, periodEnd, source: "ESEF/XBRL local", publicationEstimated: !publishedAt,
        roe: netIncome != null && equity ? netIncome / Math.abs(equity) : null,
        grossMargin: gross != null && revenue ? gross / revenue : null,
        leverage: liabilities != null && equity ? liabilities / Math.abs(equity) : null,
        revGrowth: revenue != null && previousRevenue ? revenue / previousRevenue - 1 : null,
      });
    }
  }
  return [...new Map(points.map((point) => [point.periodEnd + ":" + point.filed, point])).values()]
    .sort((a, b) => a.filed.localeCompare(b.filed));
}

function normalizeLegalName(value: string): string {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Acepta únicamente un LEI único cuyo nombre legal coincide exactamente. */
export function parseGleifLeiSearch(input: unknown, companyName: string): string | null {
  if (!input || typeof input !== "object" || !("data" in input) || !Array.isArray((input as { data?: unknown }).data))
    throw new Error("GLEIF API: respuesta JSON:API inválida");
  const target = normalizeLegalName(companyName);
  const matches = ((input as { data: { id?: string; attributes?: Record<string, unknown> }[] }).data)
    .filter((record) => {
      const entity = record.attributes?.entity as Record<string, unknown> | undefined;
      const legalName = entity?.legalName as Record<string, unknown> | undefined;
      const registration = record.attributes?.registration as Record<string, unknown> | undefined;
      return normalizeLegalName(String(legalName?.name ?? "")) === target
        && entity?.status === "ACTIVE"
        && registration?.status === "ISSUED"
        && /^[A-Z0-9]{20}$/.test(record.id ?? "");
    });
  return matches.length === 1 ? matches[0]?.id ?? null : null;
}

export async function resolveLeiForTicker(ticker: string, companyName?: string): Promise<string> {
  const mapPath = resolve(process.cwd(), "data", "esef", "lei-map.json");
  const mapping = JSON.parse(await readFile(mapPath, "utf8")) as Record<string, string>;
  const mapped = mapping[ticker.toUpperCase()];
  if (mapped && /^[A-Z0-9]{20}$/.test(mapped)) return mapped;
  if (!companyName?.trim()) throw new Error("No hay LEI en lei-map.json y falta la razón social para consultar GLEIF: " + ticker);

  const cachePath = resolve(process.cwd(), "data", "cache", "lei-map-cache.json");
  const normalizedName = normalizeLegalName(companyName);
  try {
    const cache = JSON.parse(await readFile(cachePath, "utf8")) as Record<string, { lei?: string; normalizedName?: string }>;
    const entry = cache[ticker.toUpperCase()];
    if (entry?.normalizedName === normalizedName && entry.lei && /^[A-Z0-9]{20}$/.test(entry.lei)) return entry.lei;
  } catch { /* caché todavía no creada */ }

  const url = new URL("https://api.gleif.org/api/v1/lei-records");
  url.searchParams.set("filter[entity.legalName]", companyName);
  url.searchParams.set("page[size]", "10");
  const response = await fetch(url, {
    signal: AbortSignal.timeout(30000),
    headers: { accept: "application/vnd.api+json" },
  });
  if (!response.ok) throw new Error("GLEIF API HTTP " + response.status + " al resolver " + ticker);
  const lei = parseGleifLeiSearch(await response.json(), companyName);
  if (!lei) throw new Error("GLEIF no devolvió un LEI único, activo y exacto para " + companyName + " (" + ticker + ")");
  const cache = await readFile(cachePath, "utf8").then((value) => JSON.parse(value) as Record<string, unknown>)
    .catch(() => ({} as Record<string, unknown>));
  cache[ticker.toUpperCase()] = { lei, normalizedName, legalName: companyName, verifiedAt: new Date().toISOString(), source: "GLEIF API" };
  await mkdir(dirname(cachePath), { recursive: true });
  const temp = cachePath + "." + process.pid + ".tmp";
  await writeFile(temp, JSON.stringify(cache, null, 2), "utf8");
  await rename(temp, cachePath);
  return lei;
}

/** ESEF primario: informes locales y después índice público JSON:API de filings.xbrl.org. */
export async function loadEsefFundamentals(ticker: string, companyName?: string): Promise<FundamentalRecord[]> {
  const lei = await resolveLeiForTicker(ticker, companyName);
  const packageConfigRaw = process.env.ESEF_REPORT_PACKAGE_URLS_JSON?.trim();
  if (packageConfigRaw) {
    let packageConfig: Record<string, { url?: string; publishedAt?: string }> = {};
    try { packageConfig = JSON.parse(packageConfigRaw) as typeof packageConfig; }
    catch { throw new Error("ESEF_REPORT_PACKAGE_URLS_JSON debe ser un objeto JSON indexado por LEI"); }
    const configured = packageConfig[lei];
    if (configured?.url) {
      try { return await loadEsefReportPackage(configured.url, lei, configured.publishedAt ?? null); }
      catch (error) { console.warn("ESEF report package fallback:", error instanceof Error ? error.message : String(error)); }
    }
  }
  try {
    const local = await loadLocalEsefFundamentals(lei);
    if (local.some((point) => point.roe != null || point.grossMargin != null || point.leverage != null || point.revGrowth != null)) return local;
  } catch { /* el índice público es el siguiente proveedor */ }

  const indexUrl = new URL("https://filings.xbrl.org/api/filings");
  indexUrl.searchParams.set("filter[entity.lei]", lei);
  indexUrl.searchParams.set("sort", "-period_end");
  indexUrl.searchParams.set("page[size]", "10");
  indexUrl.searchParams.set("include", "entity");
  const userAgent = process.env.ESEF_USER_AGENT?.trim()
    || process.env.SEC_USER_AGENT?.trim()
    || "InversionQuant/1.0 (public ESEF fundamentals research)";
  const indexResponse = await fetch(indexUrl, {
    signal: AbortSignal.timeout(30000),
    headers: { accept: "application/vnd.api+json", "user-agent": userAgent },
  });
  if (!indexResponse.ok) throw new Error("filings.xbrl.org index HTTP " + indexResponse.status + " para " + ticker);
  const index = await indexResponse.json() as {
    data?: { id?: string; attributes?: Record<string, unknown>; relationships?: Record<string, { data?: { id?: string } }> }[];
    included?: { id?: string; type?: string; attributes?: Record<string, unknown> }[];
  };
  const entities = new Map((index.included ?? []).filter((item) => item.type === "entity")
    .map((item) => [item.id ?? "", item.attributes ?? {}]));
  const rows = (index.data ?? []).filter((row) => {
    const attrs = row.attributes ?? {};
    const relationId = row.relationships?.entity?.data?.id ?? "";
    const entity = entities.get(relationId) ?? {};
    const rowLei = String(attrs.lei ?? entity.lei ?? entity.identifier ?? "").split(":").at(-1)?.toUpperCase();
    if (rowLei && rowLei !== lei) return false;
    const filingType = String(attrs.filing_system ?? attrs.regime ?? attrs.filing_type ?? attrs.fxo_id ?? row.id ?? "");
    return /(^|[-_])ESEF($|[-_])/i.test(filingType);
  }).sort((a, b) => String(b.attributes?.period_end ?? "").localeCompare(String(a.attributes?.period_end ?? "")));
  if (!rows.length) throw new Error("filings.xbrl.org no tiene informes ESEF indexados para el LEI " + lei);
  const seenPeriods = new Set<string>();
  const points: FundamentalRecord[] = [];
  for (const row of rows) {
    const attrs = row.attributes ?? {};
    const periodEnd = xbrlDate(String(attrs.period_end ?? ""));
    if (!periodEnd || seenPeriods.has(periodEnd)) continue;
    const jsonPath = String(attrs.json_url ?? "");
    if (!jsonPath) continue;
    const jsonUrl = new URL(jsonPath, "https://filings.xbrl.org/");
    if (jsonUrl.protocol !== "https:" || jsonUrl.hostname !== "filings.xbrl.org")
      throw new Error("URL xBRL-JSON fuera del dominio esperado");
    const reportResponse = await fetch(jsonUrl, {
      signal: AbortSignal.timeout(60000),
      headers: { accept: "application/json", "user-agent": userAgent },
    });
    if (!reportResponse.ok) throw new Error("xBRL-JSON HTTP " + reportResponse.status + " para " + ticker);
    const report = await reportResponse.json() as unknown;
    const publishedAt = xbrlDate(String(attrs.published ?? ""));
    const parsed = parseXbrlJsonFundamentals(report, lei, publishedAt);
    const selected = parsed.filter((point) => point.periodEnd === periodEnd);
    if (selected.length) {
      points.push(...selected);
      seenPeriods.add(periodEnd);
    }
    if (seenPeriods.size >= 5) break;
  }
  if (!points.length) throw new Error("Los informes ESEF localizados para " + ticker + " no contienen ratios consolidados reconocibles");
  return points.sort((a, b) => a.filed.localeCompare(b.filed));
}

type SecForeignIssuer = { cik:string; legalName:string };
export async function loadSecForeignFundamentals(ticker:string):Promise<FundamentalRecord[]>{
 const map=JSON.parse(await readFile(resolve(process.cwd(),"data","esef","sec-cik-map.json"),"utf8")) as Record<string,SecForeignIssuer>;
 const issuer=map[ticker.toUpperCase()]; if(!issuer||!/^\d{10}$/.test(issuer.cik)) throw new Error("No hay CIK SEC configurado para "+ticker);
 const headers=secRequestHeaders(true);
 const sr=await fetch("https://data.sec.gov/submissions/CIK"+issuer.cik+".json",{headers,signal:AbortSignal.timeout(20000)});
 if(!sr.ok) throw new Error("SEC submissions HTTP "+sr.status+" para "+ticker);
 const sub=await sr.json() as {filings?:{recent?:Record<string,unknown[]>}}; const recent=sub.filings?.recent??{};
 const forms=(recent.form??[]) as string[], accessions=(recent.accessionNumber??[]) as string[], dates=(recent.filingDate??[]) as string[], docs=(recent.primaryDocument??[]) as string[];
 const candidates=forms.map((form,i)=>({form,accession:accessions[i],filed:dates[i],doc:docs[i]})).filter(x=>["20-F","10-K","40-F"].includes(x.form)&&typeof x.accession==="string"&&typeof x.filed==="string"&&typeof x.doc==="string").sort((x,y)=>String(y.filed).localeCompare(String(x.filed)));
 const filing=candidates[0]; if(!filing) throw new Error("SEC sin filing anual 20-F/10-K/40-F para "+ticker);
 const url=new URL("https://www.sec.gov/Archives/edgar/data/"+Number(issuer.cik)+"/"+filing.accession!.replace(/-/g,"")+"/"+filing.doc);
 const response=await fetch(url,{headers,signal:AbortSignal.timeout(45000)}); if(!response.ok) throw new Error("SEC filing HTTP "+response.status+" para "+ticker);
 const xml=await response.text(); if(!xml.toLowerCase().includes(issuer.legalName.toLowerCase())) throw new Error("SEC filing no coincide con "+issuer.legalName);
 const points=parseInlineXbrlFundamentals(xml,filing.filed!,"SEC Inline XBRL ("+filing.form+")",String(Number(issuer.cik)));
 if(!points.length||!points.some(p=>p.roe!=null||p.grossMargin!=null||p.leverage!=null||p.revGrowth!=null)) throw new Error("SEC filing anual sin ratios extraíbles para "+ticker);
 return points;
}

export async function loadFmpFundamentals(ticker: string): Promise<FundamentalRecord[]> {
  const key = process.env.FMP_API_KEY?.trim();
  if (!key) throw new Error("FMP_API_KEY no configurada");
  let providerTicker = ticker;
  try {
    const symbolMap = JSON.parse(process.env.FMP_SYMBOL_MAP ?? "{}") as Record<string, string>;
    providerTicker = symbolMap[ticker.toUpperCase()] ?? ticker;
  } catch {
    throw new Error("FMP_SYMBOL_MAP debe ser un objeto JSON ticker → símbolo FMP");
  }
  const makeUrl = (endpoint: string) => {
    const url = new URL("https://financialmodelingprep.com/stable/" + endpoint);
    url.searchParams.set("symbol", providerTicker);
    url.searchParams.set("period", "annual");
    url.searchParams.set("limit", "10");
    url.searchParams.set("apikey", key);
    return url;
  };
  const headers = { accept: "application/json" };
  const [incomeResponse, balanceResponse] = await Promise.all([
    fetch(makeUrl("income-statement"), { signal: AbortSignal.timeout(30000), headers }),
    fetch(makeUrl("balance-sheet-statement"), { signal: AbortSignal.timeout(30000), headers }),
  ]);
  if (!incomeResponse.ok) throw new Error("FMP income-statement HTTP " + incomeResponse.status);
  if (!balanceResponse.ok) throw new Error("FMP balance-sheet-statement HTTP " + balanceResponse.status);
  const income = await incomeResponse.json() as Record<string, unknown>[];
  const balance = await balanceResponse.json() as Record<string, unknown>[];
  if (!Array.isArray(income) || !Array.isArray(balance)) throw new Error("FMP devolvió un formato de estados financieros no válido");
  const balanceByDate = new Map(balance.map((row) => [String(row.date ?? ""), row]));
  const lag = Math.max(180, Number(process.env.FMP_UNKNOWN_PUBLICATION_LAG_DAYS ?? 180) || 180);
  const result: FundamentalRecord[] = [];
  for (const row of income) {
    const periodEnd = xbrlDate(String(row.date ?? ""));
    if (!periodEnd) continue;
    const bs = balanceByDate.get(periodEnd) ?? {};
    const num = (value: unknown) => value == null || value === "" ? null : Number(value);
    const revenue = num(row.revenue);
    const gross = num(row.grossProfit);
    const netIncome = num(row.netIncome);
    const equity = num(bs.totalStockholdersEquity ?? bs.totalStockholderEquity ?? bs.totalEquity);
    const liabilities = num(bs.totalLiabilities);
    // FMP documenta que filingDate internacional puede ser la fecha de cierre.
    // Solo aceptamos acceptedDate si es posterior al cierre; en otro caso usamos
    // un retardo conservador de 180 días y lo marcamos como estimado.
    const accepted = xbrlDate(String(row.acceptedDate ?? ""));
    const exact = accepted != null && accepted > periodEnd;
    const filed = exact ? accepted! : new Date(Date.parse(periodEnd + "T00:00:00Z") + lag * 86400000).toISOString().slice(0, 10);
    const previous = income.filter((candidate) => String(candidate.date ?? "") < periodEnd)
      .sort((a, b) => String(b.date ?? "").localeCompare(String(a.date ?? "")))[0];
    const previousRevenue = previous ? num(previous.revenue) : null;
    result.push({
      filed, periodEnd, source: "Financial Modeling Prep",
      publicationEstimated: !exact,
      roe: netIncome != null && equity != null && equity !== 0 ? netIncome / Math.abs(equity) : null,
      grossMargin: gross != null && revenue != null && revenue !== 0 ? gross / revenue : null,
      leverage: liabilities != null && equity != null && equity !== 0 ? liabilities / Math.abs(equity) : null,
      revGrowth: revenue != null && previousRevenue != null && previousRevenue !== 0 ? revenue / previousRevenue - 1 : null,
    });
  }
  return result.sort((a, b) => a.filed.localeCompare(b.filed));
}

export async function loadEodhdFundamentals(ticker: string): Promise<FundamentalRecord[]> {
  const key = process.env.EODHD_API_KEY?.trim();
  if (!key) throw new Error("EODHD_API_KEY no configurada");
  const url = new URL("https://eodhd.com/api/v1.1/fundamentals/" + encodeURIComponent(ticker));
  url.searchParams.set("api_token", key);
  url.searchParams.set("fmt", "json");
  url.searchParams.set("filter", "Financials::Income_Statement::yearly,Financials::Balance_Sheet::yearly");
  const response = await fetch(url, { signal: AbortSignal.timeout(30000), headers: { accept: "application/json" } });
  if (!response.ok) throw new Error("EODHD Fundamentals HTTP " + response.status);
  const json = await response.json() as Record<string, unknown>;
  const financials = json.Financials as Record<string, unknown> | undefined;
  const income = financials?.Income_Statement as Record<string, unknown> | undefined;
  const balance = financials?.Balance_Sheet as Record<string, unknown> | undefined;
  const yearlyIncome = (income?.yearly ?? {}) as Record<string, Record<string, unknown>>;
  const yearlyBalance = (balance?.yearly ?? {}) as Record<string, Record<string, unknown>>;
  const lag = Math.max(1, Number(process.env.FUNDAMENTALS_UNKNOWN_PUBLICATION_LAG_DAYS ?? 120) || 120);
  const result: FundamentalRecord[] = [];
  for (const periodEnd of Object.keys(yearlyIncome).sort()) {
    const inc = yearlyIncome[periodEnd] ?? {};
    const bal = yearlyBalance[periodEnd] ?? {};
    const publication = String(inc.filing_date ?? bal.filing_date ?? "");
    const exact = /^\d{4}-\d{2}-\d{2}$/.test(publication);
    const filed = exact ? publication : new Date(new Date(periodEnd + "T00:00:00Z").getTime() + lag * 86400000).toISOString().slice(0, 10);
    const num = (value: unknown) => value == null || value === "" ? null : Number(value);
    const revenue = num(inc.totalRevenue ?? inc.revenue);
    const gross = num(inc.grossProfit);
    const netIncome = num(inc.netIncome);
    const equity = num(bal.totalStockholderEquity ?? bal.totalShareholderEquity);
    const liabilities = num(bal.totalLiab ?? bal.totalLiabilities);
    const previousDates = Object.keys(yearlyIncome).filter((d) => d < periodEnd).sort();
    const previousRevenue = previousDates.length ? num(yearlyIncome[previousDates.at(-1) ?? ""]?.totalRevenue ?? yearlyIncome[previousDates.at(-1) ?? ""]?.revenue) : null;
    result.push({
      filed, periodEnd, source: "EODHD",
      publicationEstimated: !exact,
      roe: netIncome != null && equity ? netIncome / Math.abs(equity) : null,
      grossMargin: gross != null && revenue ? gross / revenue : null,
      leverage: liabilities != null && equity ? liabilities / Math.abs(equity) : null,
      revGrowth: revenue != null && previousRevenue ? revenue / previousRevenue - 1 : null,
    });
  }
  return result;
}

export async function loadNonUsFundamentals(ticker: string, companyName?: string): Promise<FundamentalRecord[]> {
  const providers = [
    { name: "ESEF/XBRL", load: () => loadEsefFundamentals(ticker, companyName) },
    { name: "SEC Inline XBRL (foreign issuer)", load: () => loadSecForeignFundamentals(ticker) },
    ...(process.env.FMP_API_KEY?.trim() ? [{ name: "Financial Modeling Prep", load: () => loadFmpFundamentals(ticker) }] : []),
    ...(process.env.EODHD_API_KEY?.trim() ? [{ name: "EODHD (último fallback)", load: () => loadEodhdFundamentals(ticker) }] : []),
  ];
  const errors: string[] = [];
  for (const provider of providers) {
    try {
      const points = await provider.load();
      const usable = points.filter((point) => point.roe != null || point.grossMargin != null || point.leverage != null || point.revGrowth != null);
      if (usable.length) return filterPointInTime(usable, new Date().toISOString().slice(0, 10));
      errors.push(provider.name + ": respuesta sin ratios utilizables");
    } catch (error) {
      errors.push(provider.name + ": " + (error instanceof Error ? error.message : String(error)));
    }
  }
  throw new Error(errors.join(" | ") || "No hay fundamentales no estadounidenses disponibles");
}
