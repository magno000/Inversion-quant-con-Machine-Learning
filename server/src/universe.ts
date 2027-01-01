// Fase 4: universo de acciones (S&P 500, Russell 3000, Nasdaq 100,
// EuroStoxx 50, STOXX Europe 600, Ibex 35 y emergentes) con
// proveedores públicos sin clave: Wikipedia (constituyentes), iShares
// (holdings públicos Russell/EM), Yahoo Finance/Stooq (precios mensuales)
// y SEC EDGAR (ratios EE. UU. point-in-time por fecha de presentación).
// La composición es la actual: el backtest tiene sesgo de supervivencia.
import { eq } from "drizzle-orm";
import { currencyForMarketSymbol, parseStooqMonthlyCsv, retryDelayMs, retryIsDue, stooqSymbolCandidates } from "./marketData.js";
import * as schema from "./schema.js";
import type { Ctx } from "./runtime.js";
import { buildProviderMetadata, isUsIndexMembership, loadLocalConstituents, loadNonUsFundamentals, loadSecNportConstituents, minimumConstituentCount, parseIsharesCutoffDate, secRequestHeaders, withFallback, withPersistentConstituentCache, type FundamentalRecord } from "./dataSources.js";

export type Constituent = {
  symbol: string; name: string; sector: string; index: string;
};
const UA_WIKI = { "user-agent": "inversion-quant/1.0 (research; github magno000)" };
const UA_BROWSER = {
  "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126 Safari/537.36",
};
export const INDEX_LABELS = [
  "S&P 500", "Russell 3000", "Nasdaq 100",
  "EuroStoxx 50", "STOXX Europe 600", "Ibex 35", "Emergentes",
] as const;

const cleanCell = (s: string) => s
  .replace(/\{\{(?:flag|Flagicon|GER|FRA|ESP|ITA|NLD|BEL|CHE|SWE|DNK|NOR|FIN|POL|GRC|AUT|IRL|PRT|LUX)\|?([^}]*)\}\}/gi, " $1 ")
  .replace(/\{\{[^}]*\}\}/g, " ").replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, "$2")
  .replace(/\[\[([^\]]*)\]\]/g, "$1").replace(/<[^>]+>/g, " ")
  .replace(/'''?/g, "").replace(/\s+/g, " ").trim();
const normSymbol = (s: string) => s.trim().toUpperCase()
  .replace(/\s+/g, "").replace(/\.([A-Z])$/, "-$1");

async function fetchRetry(url: string, init?: RequestInit): Promise<Response> {
  let last: unknown = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try { return await fetch(url, init); }
    catch (e) { last = e; await new Promise((r) => setTimeout(r, 800 * (attempt + 1))); }
  }
  throw last instanceof Error ? last : new Error("fetch failed");
}
async function wikiText(page: string): Promise<string> {
  const res = await fetchRetry(
    `https://en.wikipedia.org/w/api.php?action=parse&page=${page}&prop=wikitext&format=json`,
    { headers: UA_WIKI },
  );
  if (!res.ok) throw new Error(`Wikipedia ${page}: HTTP ${res.status}`);
  const j = (await res.json()) as { parse?: { wikitext?: { "*": string } } };
  const text = j.parse?.wikitext?.["*"];
  if (!text) throw new Error(`Wikipedia ${page}: sin wikitext`);
  return text;
}
function tableRows(text: string, fromMarker?: string): string[][] {
  const start = fromMarker ? text.indexOf(fromMarker) : 0;
  const slice = start >= 0 ? text.slice(start) : text;
  return slice.split("|-").map((row) =>
    row.split(/\|\||\n\|/).map(cleanCell).filter((c) => c.length > 0));
}
async function wikiSp500(): Promise<Constituent[]> {
  const text = await wikiText("List_of_S%26P_500_companies");
  const out: Constituent[] = [];
  for (const m of text.matchAll(/\{\{(?:NyseSymbol|NasdaqSymbol)\|([^}]+)\}\}\s*\n\|\|\s*\[\[([^\]|]+)(?:\|[^\]]*)?\]\]\s*\n\|\|\s*([^\n|]+)/g)) {
    out.push({ symbol: normSymbol(m[1] ?? ""), name: cleanCell(m[2] ?? ""),
      sector: cleanCell(m[3] ?? ""), index: "S&P 500" });
  }
  return out;
}
async function wikiNasdaq100(): Promise<Constituent[]> {
  const text = await wikiText("List_of_NASDAQ-100_companies");
  const out: Constituent[] = [];
  for (const row of tableRows(text)) {
    const sym = row[0] ?? "";
    if (/^[A-Z][A-Z0-9.]{0,6}$/.test(sym) && row.length >= 4)
      out.push({ symbol: normSymbol(sym), name: row[1] ?? sym,
        sector: row[3] ?? "", index: "Nasdaq 100" });
  }
  return out;
}
async function wikiEuroStoxx50(): Promise<Constituent[]> {
  const text = await wikiText("EURO_STOXX_50");
  const out: Constituent[] = [];
  for (const row of tableRows(text, 'id="constituents"')) {
    const sym = row[0] ?? "";
    if (/^[A-Z0-9]+\.[A-Z]{1,3}$/.test(sym))
      out.push({ symbol: sym, name: row[2] ?? sym, sector: row[5] ?? "", index: "EuroStoxx 50" });
  }
  return out;
}
async function wikiStoxx600(): Promise<Constituent[]> {
  const text = await wikiText("STOXX_Europe_600");
  const suffix: Record<string, string> = {
    "United Kingdom": ".L", Italy: ".MI", Sweden: ".ST", Netherlands: ".AS",
    Belgium: ".BR", Switzerland: ".SW", France: ".PA", Germany: ".DE",
    Spain: ".MC", Denmark: ".CO", Norway: ".OL", Finland: ".HE",
    Poland: ".WA", Greece: ".AT", Austria: ".VI", Ireland: ".IR",
    Portugal: ".LS", Luxembourg: ".LU",
  };
  const out: Constituent[] = [];
  for (const row of tableRows(text, 'id="constituents"')) {
    if (row.length < 5) continue;
    const tickerCell = row[1] ?? "";
    const ticker = (tickerCell.split(/\s+/).pop() ?? "").replace(/[^A-Z0-9.-]/gi, "").toUpperCase();
    const country = Object.keys(suffix).find((c) => (row[4] ?? "").includes(c)) ?? "";
    if (!ticker || !/[A-Z]/.test(ticker) || ticker.length > 12) continue;
    const symbol = ticker.includes(".") ? ticker : ticker + (suffix[country] ?? "");
    out.push({ symbol, name: row[0] ?? ticker, sector: row[row.length - 1] ?? "",
      index: "STOXX Europe 600" });
  }
  return out;
}
async function wikiIbex35(): Promise<Constituent[]> {
  const text = await wikiText("IBEX_35");
  const out: Constituent[] = [];
  for (const m of text.matchAll(/ISIN=[A-Z0-9]+\s+([A-Z0-9]+\.MC)\]\s*\n\|\[\[([^\]|]+)(?:\|([^\]]*))?\]\]\s*\n\|([^\n]+)/g)) {
    out.push({ symbol: m[1] ?? "", name: cleanCell(m[3] || m[2] || ""),
      sector: cleanCell(m[4] ?? ""), index: "Ibex 35" });
  }
  return out;
}
// iShares: holdings públicos en CSV. Si el proveedor devuelve HTML
// (protección anti-bot), se registra el fallo y la cobertura lo refleja.
async function isharesHoldings(productId: string, slug: string, file: string, index: string): Promise<{ stocks: Constituent[]; cutoffDate: string | null }> {
  const url = `https://www.ishares.com/us/products/${productId}/${slug}/1467271812596.ajax` +
    `?fileType=csv&fileName=${file}_holdings&dataType=fund`;
  const res = await fetchRetry(url, { headers: UA_BROWSER });
  if (!res.ok) throw new Error(`iShares ${file}: HTTP ${res.status}`);
  const text = await res.text();
  if (text.trimStart().startsWith("<"))
    throw new Error(`iShares ${file}: respuesta HTML, no CSV (posible protección anti-bot)`);
  const lines = text.split(/\r?\n/);
  const headIdx = lines.findIndex((l) => /^Ticker,/i.test(l));
  if (headIdx < 0) throw new Error(`iShares ${file}: CSV sin cabecera Ticker`);
  const splitCsv = (line: string) => {
    const cells: string[] = []; let cur = "", quoted = false;
    for (const ch of line) {
      if (ch === '"') quoted = !quoted;
      else if (ch === "," && !quoted) { cells.push(cur); cur = ""; }
      else cur += ch;
    }
    cells.push(cur);
    return cells.map((c) => c.trim());
  };
  const head = splitCsv(lines[headIdx] ?? "");
  const col = (name: string) => head.findIndex((h) => h.toLowerCase() === name);
  const iTicker = col("ticker"), iName = col("name"), iSector = col("sector"),
    iAsset = col("asset class"), iLoc = col("location");
  const out: Constituent[] = [];
  for (const line of lines.slice(headIdx + 1)) {
    if (!line.trim()) continue;
    const c = splitCsv(line);
    const ticker = (c[iTicker] ?? "").trim();
    const asset = iAsset >= 0 ? (c[iAsset] ?? "") : "Equity";
    if (!ticker || ticker === "-" || !/equity/i.test(asset)) continue;
    out.push({
      symbol: normSymbol(ticker), name: c[iName] ?? ticker,
      sector: iSector >= 0 ? (c[iSector] ?? "") : "",
      index,
    });
    void iLoc;
  }
  return { stocks: out, cutoffDate: parseIsharesCutoffDate(text) };
}

export async function fetchConstituents() {
  type IndexResult = { stocks: Constituent[]; provider: string; cutoffDate: string | null; publicationDate: string | null };
  type IndexPayload = Omit<IndexResult, "provider">;
  const jobs: [string, () => Promise<IndexResult>][] = [
    ["S&P 500", async () => ({ stocks: await wikiSp500(), provider: "Wikipedia", cutoffDate: null, publicationDate: null })],
    ["Russell 3000", async () => {
      const result = await withFallback<IndexPayload>([
        { name: "iShares", load: async () => { const data = await isharesHoldings("239714", "ishares-russell-3000-etf", "IWV", "Russell 3000"); return { stocks: data.stocks, cutoffDate: data.cutoffDate, publicationDate: null }; } },
        { name: "SEC N-PORT", load: async () => { const data = await loadSecNportConstituents("Russell 3000"); return { stocks: data.stocks.map((s) => ({ ...s, index: "Russell 3000" })), cutoffDate: data.cutoffDate, publicationDate: data.filed }; } },
        { name: "Archivo local", load: async () => { const data = await loadLocalConstituents("Russell 3000"); return { stocks: data.stocks.map((s) => ({ ...s, index: "Russell 3000" })), cutoffDate: data.cutoffDate, publicationDate: null }; } },
      ], (value) => value.stocks.length >= minimumConstituentCount("Russell 3000"));
      return { ...result.value, provider: result.provider };
    }],
    ["Nasdaq 100", async () => ({ stocks: await wikiNasdaq100(), provider: "Wikipedia", cutoffDate: null, publicationDate: null })],
    ["EuroStoxx 50", async () => ({ stocks: await wikiEuroStoxx50(), provider: "Wikipedia", cutoffDate: null, publicationDate: null })],
    ["STOXX Europe 600", async () => ({ stocks: await wikiStoxx600(), provider: "Wikipedia", cutoffDate: null, publicationDate: null })],
    ["Ibex 35", async () => ({ stocks: await wikiIbex35(), provider: "Wikipedia", cutoffDate: null, publicationDate: null })],
    ["Emergentes", async () => {
      // La función central prioriza el workbook EEM de BlackRock/iShares;
      // después intenta SEC N-PORT y el CSV público alternativo de iShares.
      const data = await loadSecNportConstituents("Emergentes");
      return {
        stocks: data.stocks.map((stock) => ({ ...stock, index: "Emergentes" })),
        cutoffDate: data.cutoffDate,
        publicationDate: data.provider === "SEC N-PORT" ? data.filed : null,
        provider: data.provider,
      };
    }],
  ];
  const coverage: Record<string, {
    count: number; error: string | null; source: string; provider: string;
    cutoffDate: string | null; publicationDate: string | null; delayDays: number | null;
    delayBasis: "publication" | "cutoff" | "unknown"; cacheUsed: boolean;
    cacheAgeDays: number | null; cacheSavedAt: string | null; fallbackError: string | null;
  }> = {};
  const merged = new Map<string, { symbol: string; name: string; sector: string; indices: Set<string> }>();
  for (const [label, fn] of jobs) {
    try {
      const minimum = minimumConstituentCount(label);
      const loadWithLocalFallback = async (): Promise<IndexResult> => {
        try {
          const result = await fn();
          if (result.stocks.length < minimum) {
            throw new Error("solo " + result.stocks.length + " constituyentes parseados; mínimo exigido: " + minimum);
          }
          return result;
        } catch (primaryError) {
          try {
            const local = await loadLocalConstituents(label);
            const stocks = local.stocks.map((stock) => ({ ...stock, index: label }));
            if (stocks.length >= minimum) {
              return { stocks, provider: "Archivo local", cutoffDate: local.cutoffDate, publicationDate: null };
            }
          } catch { /* no hay archivo local válido para este índice */ }
          throw primaryError;
        }
      };
      const cachedResult = await withPersistentConstituentCache<IndexResult>(label, loadWithLocalFallback, minimum);
      const result = cachedResult.value;
      const metadata = buildProviderMetadata(result.provider, result.cutoffDate, result.publicationDate);
      coverage[label] = {
        count: result.stocks.length, error: cachedResult.fallbackError,
        source: result.provider, provider: result.provider,
        cutoffDate: result.cutoffDate, publicationDate: result.publicationDate,
        delayDays: metadata.delayDays, delayBasis: metadata.delayBasis,
        cacheUsed: cachedResult.cacheUsed, cacheAgeDays: cachedResult.cacheAgeDays,
        cacheSavedAt: cachedResult.cacheSavedAt, fallbackError: cachedResult.fallbackError,
      };
      for (const item of result.stocks) {
        if (!item.symbol) continue;
        const cur = merged.get(item.symbol) ?? { symbol: item.symbol, name: item.name, sector: item.sector, indices: new Set<string>() };
        cur.indices.add(label);
        if (!cur.name && item.name) cur.name = item.name;
        if (!cur.sector && item.sector) cur.sector = item.sector;
        merged.set(item.symbol, cur);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      coverage[label] = {
        count: 0, error: message, source: "Sin datos", provider: "Sin datos",
        cutoffDate: null, publicationDate: null, delayDays: null, delayBasis: "unknown",
        cacheUsed: false, cacheAgeDays: null, cacheSavedAt: null, fallbackError: message,
      };
    }
    await new Promise((r) => setTimeout(r, 600));
  }
  return { coverage, stocks: [...merged.values()] };
}

export async function saveUniverse(ctx: Ctx) {
  const { coverage, stocks } = await fetchConstituents();
  const db = ctx.db();
  const existing = new Map((await db.select().from(schema.stockData))
    .map((r) => [r.symbol, r]));
  // Limpia la pertenencia histórica a Russell 2000. Los registros que solo
  // pertenecían a ese índice salen del universo; los compartidos conservan
  // sus demás pertenencias y sus datos de mercado.
  for (const row of existing.values()) {
    let indices: string[] = [];
    try { indices = JSON.parse(row.indicesJson) as string[]; } catch { indices = []; }
    if (!indices.includes("Russell 2000")) continue;
    const activeIndices = indices.filter((index) => index !== "Russell 2000");
    if (activeIndices.length === 0) {
      await db.delete(schema.stockData).where(eq(schema.stockData.symbol, row.symbol));
    } else {
      await db.update(schema.stockData).set({ indicesJson: JSON.stringify(activeIndices) })
        .where(eq(schema.stockData.symbol, row.symbol));
    }
  }
  for (const s of stocks) {
    const prev = existing.get(s.symbol);
    const values = {
      symbol: s.symbol, name: s.name || prev?.name || s.symbol,
      indicesJson: JSON.stringify([...s.indices]),
      sector: s.sector || prev?.sector || "",
      updatedAt: new Date(),
    };
    if (prev) await db.update(schema.stockData).set(values)
      .where(eq(schema.stockData.symbol, s.symbol));
    else await db.insert(schema.stockData).values(values);
  }
  const meta = {
    fetchedAt: new Date().toISOString(), coverage,
    totalDeduped: stocks.length,
    note: "Composición actual de cada índice (sesgo de supervivencia en el backtest).",
  };
  await setStore(ctx, "universe", meta);
  return meta;
}
export async function setStore(ctx: Ctx, key: string, value: unknown) {
  const db = ctx.db();
  const row = { key, json: JSON.stringify(value), updatedAt: new Date() };
  const found = await db.select().from(schema.gradientStore)
    .where(eq(schema.gradientStore.key, key));
  if (found.length) await db.update(schema.gradientStore).set(row)
    .where(eq(schema.gradientStore.key, key));
  else await db.insert(schema.gradientStore).values(row);
}
export async function getStore<T>(ctx: Ctx, key: string): Promise<T | null> {
  const rows = await ctx.db().select().from(schema.gradientStore)
    .where(eq(schema.gradientStore.key, key));
  if (!rows.length) return null;
  try { return JSON.parse(rows[0]?.json ?? "null") as T; } catch { return null; }
}

// ---------- Precios mensuales por lotes reanudables ----------
async function fetchYahooMonthly(symbol: string) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}` +
    `?period1=946684800&period2=${Math.floor(Date.now() / 1000)}&interval=1mo&events=div,splits`;
  const res = await fetchRetry(url, { headers: UA_BROWSER });
  if (!res.ok) throw new Error(`Yahoo HTTP ${res.status}`);
  const j = (await res.json()) as { chart?: { result?: {
    meta?: { currency?: string }; timestamp?: number[];
    indicators?: { adjclose?: { adjclose?: (number | null)[] }[];
      quote?: { close?: (number | null)[] }[] } }[] } };
  const r = j.chart?.result?.[0];
  const ts = r?.timestamp ?? [];
  const closes = r?.indicators?.adjclose?.[0]?.adjclose ??
    r?.indicators?.quote?.[0]?.close ?? [];
  const prices: Record<string, number> = {};
  ts.forEach((t, i) => {
    const c = closes[i];
    if (c != null && isFinite(c) && c > 0)
      prices[new Date(t * 1000).toISOString().slice(0, 7)] = c;
  });
  if (Object.keys(prices).length < 24) throw new Error("histórico mensual insuficiente");
  return { prices, currency: r?.meta?.currency ?? null };
}
async function fetchStooqMonthly(symbol: string) {
  const candidates = stooqSymbolCandidates(symbol);
  if (!candidates.length) throw new Error(`Stooq: mercado no soportado para ${symbol}`);
  const errors: string[] = [];
  for (const candidate of candidates) {
    try {
      // Descarga CSV público del histórico mensual; no se fuerza .us para valores extranjeros.
      const url = `https://stooq.com/q/d/l/?s=${encodeURIComponent(candidate)}&i=m`;
      const res = await fetchRetry(url, { headers: { ...UA_BROWSER, accept: "text/csv,text/plain,*/*" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return { prices: parseStooqMonthlyCsv(await res.text()), currency: currencyForMarketSymbol(symbol) };
    } catch (error) {
      errors.push(candidate + ": " + (error instanceof Error ? error.message : String(error)));
    }
  }
  throw new Error("Stooq sin histórico válido: " + errors.join(" | "));
}
type RetryEntry = { attempts: number; nextRetryAt: string; lastError: string; lastAttemptAt: string };
type RetryMap = Record<string, RetryEntry>;
export async function loadPriceBatch(ctx: Ctx, batchSize: number) {
  const db = ctx.db();
  const rows = await db.select().from(schema.stockData);
  const now = Date.now();
  const staleBefore = now - 7 * 24 * 3600 * 1000;
  const retryState = await getStore<RetryMap>(ctx, "price-retry-v1") ?? {};
  const due = rows.filter((r) => {
    if (r.priceStatus === "ok" && r.updatedAt.getTime() >= staleBefore) return false;
    return retryIsDue(retryState[r.symbol]?.nextRetryAt, now);
  });
  const pending = due.slice(0, batchSize);
  let ok = 0, failed = 0, yahooOk = 0, stooqOk = 0;
  let idx = 0;
  const workers = Array.from({ length: Math.min(4, pending.length) }, async () => {
    while (idx < pending.length) {
      const row = pending[idx++]; if (!row) continue;
      try {
        let data: { prices: Record<string, number>; currency: string | null };
        let provider = "Yahoo Finance";
        try { data = await fetchYahooMonthly(row.symbol); }
        catch (yahooError) {
          try { data = await fetchStooqMonthly(row.symbol); provider = "Stooq CSV"; }
          catch (stooqError) {
            throw new Error("Yahoo: " + (yahooError instanceof Error ? yahooError.message : String(yahooError))
              + " | Stooq: " + (stooqError instanceof Error ? stooqError.message : String(stooqError)));
          }
        }
        await db.update(schema.stockData).set({
          pricesJson: JSON.stringify(data.prices), currency: data.currency,
          priceStatus: "ok", priceError: null, updatedAt: new Date(),
        }).where(eq(schema.stockData.symbol, row.symbol));
        delete retryState[row.symbol];
        if (provider === "Yahoo Finance") yahooOk++; else stooqOk++;
        ok++;
      } catch (e) {
        failed++;
        const previous = retryState[row.symbol]?.attempts ?? 0;
        const attempts = previous + 1;
        const message = e instanceof Error ? e.message : String(e);
        retryState[row.symbol] = {
          attempts, lastAttemptAt: new Date().toISOString(), lastError: message,
          nextRetryAt: new Date(Date.now() + retryDelayMs(attempts)).toISOString(),
        };
        await db.update(schema.stockData).set({
          priceStatus: "error", priceError: message,
        }).where(eq(schema.stockData.symbol, row.symbol));
      }
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
  });
  await Promise.all(workers);
  await setStore(ctx, "price-retry-v1", retryState);
  const after = await db.select().from(schema.stockData);
  const deferred = after.filter((r) => r.priceStatus !== "ok"
    && !retryIsDue(retryState[r.symbol]?.nextRetryAt, Date.now())).length;
  return {
    attempted: pending.length, ok, failed, yahooOk, stooqOk, deferred,
    nextRetryAt: Object.values(retryState).map((v) => v.nextRetryAt).sort()[0] ?? null,
    total: after.length,
    withPrices: after.filter((r) => r.priceStatus === "ok").length,
    pending: after.filter((r) => r.priceStatus !== "ok").length,
  };
}

// ---------- Ratios SEC EDGAR (EE. UU., point-in-time) ----------
type FactPoint = { end: string; filed: string; val: number; form: string };
async function cikMap(): Promise<Map<string, number>> {
  const res = await fetch("https://www.sec.gov/files/company_tickers.json", {
    headers: secRequestHeaders(),
  });
  if (!res.ok) throw new Error(`SEC tickers HTTP ${res.status}`);
  const j = (await res.json()) as Record<string, { cik_str: number; ticker: string }>;
  return new Map(Object.values(j).map((v) => [v.ticker.toUpperCase(), v.cik_str]));
}
function annualSeries(facts: Record<string, unknown>, concept: string): FactPoint[] {
  const gaap = (facts as { facts?: { "us-gaap"?: Record<string, {
    units?: Record<string, FactPoint[]> }> } }).facts?.["us-gaap"];
  const units = gaap?.[concept]?.units ?? {};
  const pts = Object.values(units).flat()
    .filter((p) => /10-K|10-Q/.test(p.form) && isFinite(p.val));
  // Último valor presentado para cada fecha de cierre.
  const byEnd = new Map<string, FactPoint>();
  for (const p of pts.sort((a, b) => a.filed.localeCompare(b.filed))) byEnd.set(p.end, p);
  return [...byEnd.values()].sort((a, b) => a.end.localeCompare(b.end));
}
export type FundamentalPoint = FundamentalRecord;
async function fetchFundamentals(cik: number): Promise<FundamentalPoint[]> {
  const res = await fetch(
    `https://data.sec.gov/api/xbrl/companyfacts/CIK${String(cik).padStart(10, "0")}.json`,
    { headers: secRequestHeaders() },
  );
  if (!res.ok) throw new Error(`SEC companyfacts HTTP ${res.status}`);
  const facts = (await res.json()) as Record<string, unknown>;
  const get = (names: string[]) => {
    for (const n of names) {
      const s = annualSeries(facts, n);
      if (s.length) return s;
    }
    return [] as FactPoint[];
  };
  const ni = get(["NetIncomeLoss"]);
  const eqty = get(["StockholdersEquity"]);
  const rev = get(["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "SalesRevenueNet"]);
  const gross = get(["GrossProfit"]);
  const liab = get(["Liabilities"]);
  const at = (series: FactPoint[], end: string) =>
    [...series].reverse().find((p) => p.end <= end);
  const ends = [...new Set([...ni, ...rev].map((p) => p.end))].sort();
  const out: FundamentalPoint[] = [];
  for (const end of ends) {
    const n = at(ni, end), e = at(eqty, end), r = at(rev, end),
      g = at(gross, end), l = at(liab, end);
    const filed = [n, e, r, g, l].filter(Boolean)
      .map((p) => p?.filed ?? "").sort().pop() ?? end;
    const revPrev = rev.filter((p) => p.end < end).pop();
    out.push({
      filed,
      roe: n && e && e.val !== 0 ? n.val / Math.abs(e.val) : null,
      grossMargin: g && r && r.val !== 0 ? g.val / r.val : null,
      leverage: l && e && e.val !== 0 ? l.val / Math.abs(e.val) : null,
      revGrowth: r && revPrev && revPrev.val !== 0 ? r.val / revPrev.val - 1 : null,
    });
  }
  return out.filter((p) => p.roe != null || p.grossMargin != null);
}
export async function loadFundamentalsBatch(ctx: Ctx, batchSize: number) {
  const db = ctx.db();
  const rows = await db.select().from(schema.stockData);
  const now = Date.now();
  const retryState = await getStore<RetryMap>(ctx, "fundamental-retry-v1") ?? {};
  const pending = rows.filter((row) => {
    const missing = row.fundamentalsJson === "null" || row.fundamentalsJson === "[]";
    return missing && retryIsDue(retryState[row.symbol]?.nextRetryAt, now);
  }).slice(0, batchSize);
  if (!pending.length) return {
    attempted: 0, ok: 0, failed: 0, deferred: rows.filter((row) =>
      (row.fundamentalsJson === "null" || row.fundamentalsJson === "[]")
      && !retryIsDue(retryState[row.symbol]?.nextRetryAt, now)).length,
    withFundamentals: rows.filter((row) => row.fundamentalsJson !== "null" && row.fundamentalsJson !== "[]").length,
    total: rows.length, sources: {}, estimatedPublicationDates: 0, errors: [],
  };
  const usPending = pending.some((row) => isUsIndexMembership(row.indicesJson));
  const ciks = usPending ? await cikMap() : new Map<string, number>();
  let ok = 0, failed = 0, estimatedPublicationDates = 0;
  const sources: Record<string, number> = {};
  const errors: { symbol: string; error: string; nextRetryAt: string }[] = [];
  for (const row of pending) {
    try {
      let points: FundamentalPoint[];
      if (!isUsIndexMembership(row.indicesJson)) {
        points = await loadNonUsFundamentals(row.symbol, row.name);
      } else {
        const cik = ciks.get(row.symbol.toUpperCase()) ?? ciks.get(row.symbol.replace(/-/g, ".")) ?? ciks.get(row.symbol.replace(/\./g, "-"));
        if (!cik) throw new Error("sin CIK en SEC EDGAR");
        points = await fetchFundamentals(cik);
        points = points.map((point) => ({ ...point, source: "SEC Company Facts", publicationEstimated: false }));
      }
      const usable = points.filter((point) => point.roe != null || point.grossMargin != null
        || point.leverage != null || point.revGrowth != null);
      if (!usable.length) throw new Error("El proveedor no devolvió ratios fundamentales utilizables");
      await db.update(schema.stockData).set({
        fundamentalsJson: JSON.stringify(usable), updatedAt: new Date(),
      }).where(eq(schema.stockData.symbol, row.symbol));
      delete retryState[row.symbol];
      ok++;
      for (const point of usable) {
        const source = point.source ?? "SEC Company Facts";
        sources[source] = (sources[source] ?? 0) + 1;
        if (point.publicationEstimated) estimatedPublicationDates++;
      }
    } catch (e) {
      failed++;
      const message = e instanceof Error ? e.message : String(e);
      const attempts = (retryState[row.symbol]?.attempts ?? 0) + 1;
      const nextRetryAt = new Date(Date.now() + retryDelayMs(attempts)).toISOString();
      retryState[row.symbol] = { attempts, lastAttemptAt: new Date().toISOString(),
        lastError: message, nextRetryAt };
      errors.push({ symbol: row.symbol, error: message, nextRetryAt });
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  await setStore(ctx, "fundamental-retry-v1", retryState);
  const after = await db.select().from(schema.stockData);
  const deferred = after.filter((row) => (row.fundamentalsJson === "null" || row.fundamentalsJson === "[]")
    && !retryIsDue(retryState[row.symbol]?.nextRetryAt, Date.now())).length;
  return {
    attempted: pending.length, ok, failed, deferred, total: after.length, sources, errors, estimatedPublicationDates,
    withFundamentals: after.filter((row) => row.fundamentalsJson !== "null" && row.fundamentalsJson !== "[]").length,
  };
}
export async function universeStatus(ctx: Ctx) {
  const db = ctx.db();
  const rows = await db.select().from(schema.stockData);
  const meta = await getStore<Record<string, unknown>>(ctx, "universe");
  const byIndex: Record<string, { total: number; withPrices: number; withFundamentals: number }> = {};
  for (const label of INDEX_LABELS) byIndex[label] = { total: 0, withPrices: 0, withFundamentals: 0 };
  for (const r of rows) {
    let indices: string[] = [];
    try { indices = JSON.parse(r.indicesJson) as string[]; } catch { indices = []; }
    for (const ix of indices) {
      if (!INDEX_LABELS.includes(ix as (typeof INDEX_LABELS)[number])) continue;
      const entry = byIndex[ix] ?? { total: 0, withPrices: 0, withFundamentals: 0 };
      entry.total++;
      if (r.priceStatus === "ok") entry.withPrices++;
      try {
        const points = JSON.parse(r.fundamentalsJson) as FundamentalRecord[] | null;
        if (Array.isArray(points) && points.some((point) => point.roe != null || point.grossMargin != null || point.leverage != null || point.revGrowth != null)) entry.withFundamentals++;
      } catch { /* el dato corrupto no suma cobertura */ }
      byIndex[ix] = entry;
    }
  }
  const priceRetries = await getStore<RetryMap>(ctx, "price-retry-v1") ?? {};
  const fundamentalRetries = await getStore<RetryMap>(ctx, "fundamental-retry-v1") ?? {};
  const retrySummary = {
    prices: Object.entries(priceRetries).map(([symbol, value]) => ({ symbol, ...value })),
    fundamentals: Object.entries(fundamentalRetries).map(([symbol, value]) => ({ symbol, ...value })),
  };
  const fundamentalsBySymbol = rows.flatMap((row) => {
    try {
      const points = JSON.parse(row.fundamentalsJson) as FundamentalRecord[] | null;
      if (!Array.isArray(points) || points.length === 0) return [];
      const sources = [...new Set(points.map((point) => point.source ?? "SEC Company Facts"))];
      const estimatedDates = points.filter((point) => point.publicationEstimated === true)
        .map((point) => point.filed).sort();
      return [{
        symbol: row.symbol,
        source: sources.join(" / "),
        publicationEstimated: estimatedDates.length > 0,
        estimatedAvailableFrom: estimatedDates.at(-1) ?? null,
      }];
    } catch {
      return [];
    }
  }).sort((a, b) => a.symbol.localeCompare(b.symbol));
  return {
    meta, total: rows.length,
    withPrices: rows.filter((r) => r.priceStatus === "ok").length,
    withFundamentals: fundamentalsBySymbol.length,
    fundamentalsBySymbol,
    byIndex,
    retrySummary,
  };
}
