import "../src/env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fetchConstituents, INDEX_LABELS } from "../src/universe.js";
import {
  buildProviderMetadata,
  filterPointInTime,
  isUsIndexMembership,
  minimumConstituentCount,
  loadSecNportConstituents,
  loadEodhdFundamentals,
  loadSecForeignFundamentals,
  parseInlineXbrlFundamentals,
  loadEsefFundamentals,
  loadEsefReportPackage,
  loadEsefReportDocument,
  loadAfmEsefReportPackage,
  loadFmpFundamentals,
  parseXbrlJsonFundamentals,
  parseGleifLeiSearch,
  resolveLeiForTicker,
  nportXmlDocumentUrl,
  nportFilingMatchesSeries,
  parseInlineXbrl,
  parseIsharesCutoffDate,
  parseNportXml,
  secRequestHeaders,
  withFallback,
  withPersistentConstituentCache,
} from "../src/dataSources.js";

test("fallback: continúa al siguiente proveedor cuando el primario falla", async () => {
  const result = await withFallback([
    { name: "iShares", load: async () => { throw new Error("HTTP 403"); } },
    { name: "SEC N-PORT", load: async () => ["AAA", "BBB"] },
    { name: "local", load: async () => ["CCC"] },
  ], (value) => value.length >= 2);
  assert.equal(result.provider, "SEC N-PORT");
  assert.deepEqual(result.value, ["AAA", "BBB"]);
});

test("fallback: rechaza resultados incompletos y usa archivo local", async () => {
  const result = await withFallback([
    { name: "SEC", load: async () => ["AAA"] },
    { name: "local", load: async () => ["AAA", "BBB"] },
  ], (value) => value.length >= 2);
  assert.equal(result.provider, "local");
});

test("BlackRock Emergentes usa fecha de corte y no inventa fecha de publicación", () => {
  const metadata = buildProviderMetadata(
    "BlackRock/iShares (EEM holdings workbook)",
    "2026-12-30",
    null,
    new Date("2026-12-31T00:00:00Z"),
  );
  assert.equal(metadata.publicationDate, null);
  assert.equal(metadata.delayBasis, "cutoff");
  assert.equal(metadata.delayDays, 1);
});

test("filtro point-in-time excluye datos publicados después de la fecha de evaluación", () => {
  const points = [
    { filed: "2024-03-01", value: 1 },
    { filed: "2024-06-01", value: 2 },
    { filed: "2024-09-01", value: 3 },
  ];
  assert.deepEqual(filterPointInTime(points, "2024-06-30").map((point) => point.value), [1, 2]);
});

test("metadatos calculan la antigüedad desde la fecha de publicación", () => {
  const metadata = buildProviderMetadata("SEC N-PORT", "2024-06-30", "2024-08-29", new Date("2024-09-10T00:00:00Z"));
  assert.equal(metadata.provider, "SEC N-PORT");
  assert.equal(metadata.cutoffDate, "2024-06-30");
  assert.equal(metadata.publicationDate, "2024-08-29");
  assert.equal(metadata.delayDays, 12);
  assert.equal(metadata.delayBasis, "publication");
  const cutoffOnly = buildProviderMetadata("iShares", "2024-08-29", null, new Date("2024-09-10T00:00:00Z"));
  assert.equal(cutoffOnly.delayBasis, "cutoff");
});

test("parser N-PORT solo conserva posiciones con identificador de ticker explícito", () => {
  const xml = `<root>
    <invstOrSec><name>Example Corporation</name><identifiers>
      <other><otherId>EXM</otherId><otherIdType>Ticker</otherIdType></other>
    </identifiers></invstOrSec>
    <invstOrSec><name>Unmapped security</name><cusip>123456789</cusip></invstOrSec>
  </root>`;
  assert.deepEqual(parseNportXml(xml), [{ symbol: "EXM", name: "Example Corporation", sector: "" }]);
});


test("SEC N-PORT resuelve el XML original en la subcarpeta indicada por el índice", () => {
  const base = "https://www.sec.gov/Archives/edgar/data/1100663/000207169126019749/";
  const index = '<a href="xslFormNPORT-P_X01/primary_doc.xml">primary_doc.xml</a>';
  assert.equal(
    nportXmlDocumentUrl(base, index),
    base + "xslFormNPORT-P_X01/primary_doc.xml",
  );
  assert.equal(
    nportXmlDocumentUrl(base),
    base + "primary_doc.xml",
  );
});

test("SEC N-PORT identifica Russell 3000 por su Series ID oficial", () => {
  assert.equal(
    nportFilingMatchesSeries("<SERIES-ID>S000004341</SERIES-ID>", "iShares Russell 3000 ETF", "S000004341"),
    true,
  );
  assert.equal(
    nportFilingMatchesSeries("<SERIES-ID>S000004344</SERIES-ID>", "iShares Russell 3000 ETF", "S000004341"),
    false,
  );
});



const runSecIntegration = process.env.RUN_SEC_NPORT_INTEGRATION === "1";

test("integración real de universos: SEC N-PORT y BlackRock recuperan Russell 3000 y Emergentes", {
  skip: !runSecIntegration,
}, async () => {
  assert.ok(process.env.SEC_USER_AGENT?.trim(), "Configura SEC_USER_AGENT con aplicación y correo de contacto");
  for (const index of ["Russell 3000", "Emergentes"]) {
    const result = await loadSecNportConstituents(index);
    assert.ok(
      result.stocks.length >= minimumConstituentCount(index),
      `${index}: ${result.stocks.length} tickers, mínimo ${minimumConstituentCount(index)}`,
    );
    assert.equal(result.provider, index === "Emergentes" ? "BlackRock/iShares (EEM holdings workbook)" : "SEC N-PORT");
    console.log(`${result.provider} ${index}: ${result.stocks.length} tickers; corte ${result.cutoffDate}; referencia ${result.filed}`);
  }
});


test("caché persistente: conserva Russell 3000 si SEC falla con HTTP 403", async () => {
  const directory = await mkdtemp(join(tmpdir(), "quant-index-cache-"));
  const stocks = Array.from({ length: 2000 }, (_, i) => ({
    symbol: "T" + String(i).padStart(4, "0"), name: "Test issuer " + i, sector: "Test",
  }));
  try {
    const first = await withPersistentConstituentCache("Russell 3000", async () => ({
      stocks, provider: "SEC N-PORT", cutoffDate: "2026-09-30", publicationDate: "2026-11-25",
    }), 2000, directory, new Date("2026-12-01T00:00:00Z"));
    assert.equal(first.cacheUsed, false);
    const second = await withPersistentConstituentCache("Russell 3000", async () => {
      throw new Error("SEC EDGAR HTTP 403");
    }, 2000, directory, new Date("2026-12-03T00:00:00Z"));
    assert.equal(second.cacheUsed, true);
    assert.equal(second.value.stocks.length, 2000);
    assert.equal(second.value.provider, "SEC N-PORT");
    assert.equal(second.cacheAgeDays, 2);
    assert.match(second.fallbackError ?? "", /HTTP 403/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("EODHD Fundamentals v1.1 acepta el JSON documentado simulado sin clave real", async () => {
  const previousKey = process.env.EODHD_API_KEY;
  const previousFetch = globalThis.fetch;
  process.env.EODHD_API_KEY = "test-token-not-a-real-secret";
  let requestedUrl = "";
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    requestedUrl = String(input);
    return new Response(JSON.stringify({
      General: { Code: "SAN.MC", Name: "Banco Santander, S.A." },
      Financials: {
        Income_Statement: { yearly: {
          "2023-12-31": { filing_date: "2024-02-22", totalRevenue: "1000", grossProfit: "400", netIncome: "100" },
          "2024-12-31": { filing_date: "2025-02-20", totalRevenue: "1200", grossProfit: "500", netIncome: "150" },
        } },
        Balance_Sheet: { yearly: {
          "2023-12-31": { totalStockholderEquity: "500", totalLiab: "900" },
          "2024-12-31": { totalStockholderEquity: "600", totalLiab: "1000" },
        } },
      },
    }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    const points = await loadEodhdFundamentals("SAN.MC");
    assert.equal(points.length, 2);
    assert.equal(points[1]?.source, "EODHD");
    assert.equal(points[1]?.filed, "2025-02-20");
    assert.equal(points[1]?.roe, 0.25);
    assert.equal(points[1]?.grossMargin, 500 / 1200);
    assert.match(requestedUrl, /api\/v1\.1\/fundamentals\/SAN\.MC/);
    assert.match(requestedUrl, /api_token=test-token-not-a-real-secret/);
    assert.match(requestedUrl, /Financials/);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.EODHD_API_KEY;
    else process.env.EODHD_API_KEY = previousKey;
  }
});



test("GLEIF resuelve LEI solo con razón social exacta y registro activo emitido", () => {
  const lei = "724500Y6DUVHQD6OXN27";
  const record = {
    id: lei,
    attributes: {
      entity: { legalName: { name: "ASML Holding N.V." }, status: "ACTIVE" },
      registration: { status: "ISSUED" },
    },
  };
  assert.equal(parseGleifLeiSearch({ data: [record] }, "ASML Holding N.V."), lei);
  assert.equal(parseGleifLeiSearch({ data: [record] }, "ASML Holding"), null);
  assert.equal(parseGleifLeiSearch({ data: [{ ...record, attributes: {
    entity: { legalName: { name: "ASML Holding N.V." }, status: "ACTIVE" },
    registration: { status: "LAPSED" },
  } }] }, "ASML Holding N.V."), null);
  assert.equal(parseGleifLeiSearch({ data: [record, record] }, "ASML Holding N.V."), null);
});

test("parser xBRL-JSON realista calcula ratios consolidados anuales y excluye dimensiones", () => {
  const lei = "724500Y6DUVHQD6OXN27";
  const facts: Record<string, { value: string; dimensions: Record<string, string> }> = {};
  const add = (id: string, concept: string, period: string, value: number, extra: Record<string, string> = {}) => {
    facts[id] = { value: String(value), dimensions: {
      concept: "ifrs-full:" + concept, entity: "lei:" + lei, period,
      unit: "iso4217:EUR", ...extra,
    } };
  };
  add("r23", "Revenue", "2023-01-01T00:00:00/2024-01-01T00:00:00", 1000);
  add("p23", "ProfitLoss", "2023-01-01T00:00:00/2024-01-01T00:00:00", 100);
  add("g23", "GrossProfit", "2023-01-01T00:00:00/2024-01-01T00:00:00", 400);
  add("e23", "Equity", "2023-12-31T00:00:00", 500);
  add("l23", "Liabilities", "2023-12-31T00:00:00", 900);
  add("r24", "Revenue", "2024-01-01T00:00:00/2025-01-01T00:00:00", 1200);
  add("p24", "ProfitLoss", "2024-01-01T00:00:00/2025-01-01T00:00:00", 150);
  add("g24", "GrossProfit", "2024-01-01T00:00:00/2025-01-01T00:00:00", 500);
  add("e24", "Equity", "2024-12-31T00:00:00", 600);
  add("l24", "Liabilities", "2024-12-31T00:00:00", 1000);
  add("segment", "Revenue", "2024-01-01T00:00:00/2025-01-01T00:00:00", 9999, { "ifrs-full:OperatingSegmentsAxis": "ifrs-full:EuropeMember" });
  const points = parseXbrlJsonFundamentals({ facts }, lei, "2025-03-01");
  assert.equal(points.length, 2);
  assert.equal(points[1]?.source, "filings.xbrl.org ESEF");
  assert.equal(points[1]?.filed, "2025-03-01");
  assert.equal(points[1]?.publicationEstimated, false);
  assert.equal(points[1]?.roe, 0.25);
  assert.equal(points[1]?.grossMargin, 500 / 1200);
  assert.equal(points[1]?.leverage, 1000 / 600);
  assert.ok(Math.abs((points[1]?.revGrowth ?? 0) - 0.2) < 1e-12);
});

test("FMP fallback usa estados anuales y no confunde filingDate internacional con fecha de publicación", async () => {
  const previousKey = process.env.FMP_API_KEY;
  const previousFetch = globalThis.fetch;
  process.env.FMP_API_KEY = "test-fmp-token";
  const urls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    urls.push(url);
    const payload = url.includes("income-statement")
      ? [{ date: "2024-12-31", filingDate: "2024-12-31", acceptedDate: null, revenue: 1200, grossProfit: 500, netIncome: 150 }]
      : [{ date: "2024-12-31", totalStockholdersEquity: 600, totalLiabilities: 1000 }];
    return new Response(JSON.stringify(payload), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    const points = await loadFmpFundamentals("ASML");
    assert.equal(points.length, 1);
    assert.equal(points[0]?.source, "Financial Modeling Prep");
    assert.equal(points[0]?.filed, "2025-06-29");
    assert.equal(points[0]?.publicationEstimated, true);
    assert.equal(points[0]?.roe, 0.25);
    assert.equal(points[0]?.grossMargin, 500 / 1200);
    assert.equal(urls.length, 2);
    assert.ok(urls.every((url) => url.includes("apikey=test-fmp-token")));
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.FMP_API_KEY;
    else process.env.FMP_API_KEY = previousKey;
  }
});



test("ratios xBRL contrastados con cifras IFRS publicadas en el ESEF real de ASML 2025", async () => {
  const fixture = JSON.parse(await readFile(new URL("./fixtures/asml-2025-esef-facts.json", import.meta.url), "utf8")) as {
    metadata: { lei: string; publishedAt: string; periodEnd: string; source: string };
    report: unknown;
  };
  const points = parseXbrlJsonFundamentals(fixture.report, fixture.metadata.lei, fixture.metadata.publishedAt);
  const point = points.find((item) => item.periodEnd === fixture.metadata.periodEnd);
  assert.ok(point, "No se reconstruyó el ejercicio FY2025 del informe ASML");
  assert.ok(Math.abs((point.roe ?? 0) - 0.4223) < 0.0001);
  assert.ok(Math.abs((point.grossMargin ?? 0) - (16931400000 / 32667300000)) < 1e-10);
  assert.ok(Math.abs((point.leverage ?? 0) - (31391800000 / 24185000000)) < 1e-10);
  assert.ok(Math.abs((point.revGrowth ?? 0) - 0.1558) < 0.0001);
  assert.equal(point.filed, "2026-02-25");
  assert.equal(point.publicationEstimated, false);
  console.log("ASML_ESEF_REFERENCE", JSON.stringify({
    source: fixture.metadata.source, periodEnd: point.periodEnd, filed: point.filed,
    roe: point.roe, grossMargin: point.grossMargin, leverage: point.leverage, revGrowth: point.revGrowth,
  }));
});

const runFmpLiveIntegration = Boolean(process.env.FMP_API_KEY?.trim());
test("integración real FMP: distingue falta de cobertura del plan (HTTP 402)", {
  skip: !runFmpLiveIntegration,
}, async (t) => {
  const ticker = process.env.FMP_TEST_TICKER?.trim() || "ASML";
  let points: Awaited<ReturnType<typeof loadFmpFundamentals>>;
  try {
    points = await loadFmpFundamentals(ticker);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // HTTP 402 es una restricción de producto/plan de FMP, no un fallo de
    // autenticación ni una regresión del adaptador. Se registra explícitamente
    // como cobertura no disponible y no se presenta como integración validada.
    if (/FMP (?:income-statement|balance-sheet-statement) HTTP 402/.test(message)) {
      t.skip("FMP ha rechazado el endpoint por plan/cobertura (HTTP 402); usar ESEF/EODHD");
      return;
    }
    throw error;
  }
  assert.ok(points.length > 0, "FMP no devolvió estados anuales para " + ticker);
  assert.ok(points.some((point) => point.roe != null || point.grossMargin != null || point.leverage != null),
    "FMP no devolvió ratios calculables para " + ticker);
  assert.ok(points.every((point) => point.source === "Financial Modeling Prep"));
  console.log("FMP_LIVE", JSON.stringify({ ticker, points }));
});

const runGleifLiveIntegration = process.env.RUN_GLEIF_LIVE_INTEGRATION === "1";
test("integración real GLEIF: resuelve ASML por razón social exacta", {
  skip: !runGleifLiveIntegration,
}, async () => {
  const resolvedLei = await resolveLeiForTicker("ASML.GLEIF.TEST", "ASML Holding N.V.");
  assert.equal(resolvedLei, "724500Y6DUVHQD6OXN27", "GLEIF no resolvió el LEI oficial de ASML");
});

const runSecForeignLiveIntegration=process.env.RUN_SEC_FOREIGN_LIVE_INTEGRATION==="1";
test("integración real SEC Inline XBRL: ASML Países Bajos, SAP Alemania y CRH Irlanda",{skip:!runSecForeignLiveIntegration},async()=>{
 for(const ticker of ["ASML.AS","SAP.DE","CRH.L"]){const points=await loadSecForeignFundamentals(ticker);assert.ok(points.length>0,ticker+" sin periodos extraídos");assert.ok(points.some(p=>p.roe!=null||p.grossMargin!=null||p.leverage!=null),ticker+" sin ratios");assert.ok(points.every(p=>p.source?.startsWith("SEC Inline XBRL")));if(ticker==="ASML.AS"){const fy=points.find(p=>p.periodEnd==="2025-12-31");assert.ok(fy,"ASML falta FY2025");assert.ok(Math.abs((fy.roe??0)-0.4899)<0.002,"ASML ROE no concuerda con SEC US GAAP");assert.ok(Math.abs((fy.grossMargin??0)-0.5283)<0.002,"ASML gross margin no concuerda con SEC US GAAP");assert.ok(Math.abs((fy.leverage??0)-1.578)<0.01,"ASML leverage no concuerda con SEC US GAAP");assert.ok(Math.abs((fy.revGrowth??0)-0.1558)<0.002,"ASML revenue growth no concuerda con IFRS");}console.log("SEC_FOREIGN_XBRL_LIVE",JSON.stringify({ticker,points}));}
});

const runEsefLiveIntegration = process.env.RUN_ESEF_LIVE_INTEGRATION === "1";
test("integración real ESEF: descarga informe ASML desde índice documentado y extrae ratios", {
  skip: !runEsefLiveIntegration,
}, async (t) => {
  try {
    const points = await loadEsefFundamentals("ASML.AS");
    assert.ok(points.length > 0, "No se descargaron periodos ESEF reales de ASML");
    assert.ok(points.some((point) => point.roe != null), "No se extrajo ROE de un informe real");
    assert.ok(points.some((point) => point.grossMargin != null), "No se extrajo margen bruto de un informe real");
    assert.ok(points.every((point) => point.source === "filings.xbrl.org ESEF" || point.source === "ESEF/XBRL local"));
    console.log("ESEF_LIVE_ASML", JSON.stringify(points.map(({ periodEnd, filed, publicationEstimated, roe, grossMargin, leverage, revGrowth }) =>
      ({ periodEnd, filed, publicationEstimated, roe, grossMargin, leverage, revGrowth }))));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/fetch failed|ENOTFOUND|ECONNRESET|ETIMEDOUT/.test(message)) {
      t.skip("filings.xbrl.org no está accesible desde este runner; la prueba de paquetes originales se ejecuta por separado");
      return;
    }
    throw error;
  }
});

const runEsefAsmlOriginalLiveIntegration = process.env.RUN_ESEF_ASML_ORIGINAL_LIVE_INTEGRATION === "1";
test("ASML ESEF original 2025: descarga .xbri desde el registro oficial AFM y valida ratios IFRS", {
  skip: !runEsefAsmlOriginalLiveIntegration,
}, async () => {
  const lei = "724500Y6DUVHQD6OXN27";
  const detailUrl = "https://www.afm.nl/en/sector/registers/meldingenregisters/financiele-verslaggeving/details?id=A2510-03564";
  const points = await loadAfmEsefReportPackage(detailUrl, lei, "2026-02-25");
  const fy = points.find((point) => point.periodEnd === "2025-12-31");
  assert.ok(fy, "ASML: el .xbri original no contiene FY2025");
  console.log("ASML_ESEF_AFМ_FACTS_DEBUG", JSON.stringify({
    filed: fy.filed, periodEnd: fy.periodEnd, roe: fy.roe,
    grossMargin: fy.grossMargin, leverage: fy.leverage, revGrowth: fy.revGrowth,
  }));
  assert.equal(fy.source, "AFM original ESEF .xbri");
  assert.equal(fy.filed, "2026-02-25");
  assert.equal(fy.publicationEstimated, false);
  assert.ok(Math.abs((fy.roe ?? 0) - 0.4223) < 0.0003, "ASML ESEF IFRS ROE no coincide");
  assert.ok(Math.abs((fy.grossMargin ?? 0) - (16931400000 / 32667300000)) < 0.00001, "ASML ESEF IFRS margen bruto no coincide");
  assert.ok(Math.abs((fy.leverage ?? 0) - (31391800000 / 24185000000)) < 0.0001, "ASML ESEF IFRS apalancamiento no coincide");
  assert.ok(Math.abs((fy.revGrowth ?? 0) - 0.1558) < 0.0003, "ASML ESEF IFRS crecimiento de ingresos no coincide");
  console.log("ASML_ESEF_ORIGINAL_AFМ_LIVE", JSON.stringify({
    source: fy.source, lei, filed: fy.filed, periodEnd: fy.periodEnd,
    roe: fy.roe, grossMargin: fy.grossMargin, leverage: fy.leverage, revGrowth: fy.revGrowth,
  }));
});

const runEsefPackageLiveIntegration = process.env.RUN_ESEF_PACKAGE_LIVE_INTEGRATION === "1";
test("ESEF original: descarga paquetes oficiales y extrae ratios desde iXBRL", {
  skip: !runEsefPackageLiveIntegration,
}, async (t) => {
  const cases = [
    {
      country: "NO", issuer: "DOF Group", lei: "213800GIV9N2A714T434",
      urls: ["https://mb.cision.com/Main/22689/4331547/4025620.zip"],
      publishedAt: "2026-04-08",
    },
    {
      country: "IE", issuer: "CRH", lei: "549300MIDJNNTH068E74",
      urls: ["https://www.crh.com/wp-content/uploads/2025/09/549300midjnnth068e74-2022-12-31.zip"],
      publishedAt: null,
    },
    {
      country: "NL", issuer: "ASML", lei: "724500Y6DUVHQD6OXN27",
      urls: [
        "https://www.afm.nl/downloadregisterfile.aspx?enc=W3%2B45r%2FEgSt%2BMtL1GWvLPE2Leqbp4xQg3ljkJhP4gElolUDJqF3I7FQeIjKtO175g4Ya2KHQjZ8euvIcHZsTslLKR9RpKISKvkIi%2FO%2BL4SizbfMZt2UTZXwo0vQAqXA3pMl2c9wGefET1WTUh9b7ZFvFjrJE2rMG6SDX4UEnHRNlCBRomBU8ucPTmAQrJ2%2BIyi8DZ7WrC%2BeLQaBp7NYY9tNcW2MG0Ez4V448jHIxF0TtjY0703MSUGnQLV%2BDKZL8mV2z%2BDNMigbiAMSytmbVTdSYPm4FoUs8xfFWpdRrBFv4HadEZnoyK84VXWpvj091CuEQ%2FCNVRqx4YSYNANfAFFDlTTItDUgo%2FTE4hE9ehCbgHwEYeqL3BkwAYabbSpo%2B&type=financiele-verslaggeving",
        "https://www.investor.asml.com/static-files/95796fac-c952-4035-a0a0-467e3b1eca78",
      ],
      publishedAt: "2026-02-25",
    },
  ];
  for (const item of cases) {
    await t.test(item.issuer + " (" + item.country + ")", async (subtest) => {
      let points: Awaited<ReturnType<typeof loadEsefReportPackage>> | null = null;
      const errors: string[] = [];
      for (const url of item.urls) {
        try {
          points = await loadEsefReportPackage(url, item.lei, item.publishedAt);
          break;
        } catch (error) {
          errors.push((error instanceof Error ? error.message : String(error)) + " [" + new URL(url).hostname + "]");
        }
      }
      if (!points) {
        const onlySourceAccessFailures = errors.every((error) =>
          /HTTP 403|HTTP 404|no se encuentra el directorio ZIP/.test(error));
        if (item.issuer === "ASML" && onlySourceAccessFailures) {
          console.warn("ESEF_PACKAGE_LIVE_UNAVAILABLE", JSON.stringify({ issuer: item.issuer, country: item.country, errors }));
          subtest.skip("Los OAM/emisor no entregan un paquete descargable desde GitHub Actions; no se valida ASML ESEF en vivo");
          return;
        }
        assert.fail(item.issuer + ": " + errors.join(" | "));
      }
      assert.ok(points.length > 0, item.issuer + ": paquete ESEF sin periodos extraídos");
      assert.ok(points.some((point) => point.roe != null || point.grossMargin != null || point.leverage != null),
        item.issuer + ": no se extrajeron ratios desde el XHTML original");
      assert.ok(points.every((point) => point.source.includes("ESEF report package")));
      if (item.issuer === "DOF Group") {
        const fy = points.find((point) => point.periodEnd === "2025-12-31");
        assert.ok(fy, "DOF ESEF original: falta FY2025");
        assert.ok(Math.abs((fy.roe ?? 0) - 0.2285) < 0.003, "DOF ROE no concuerda con beneficio neto / patrimonio IFRS");
        assert.ok(Math.abs((fy.leverage ?? 0) - 1.0298) < 0.01, "DOF apalancamiento no concuerda con pasivos / patrimonio");
        assert.ok(Math.abs((fy.revGrowth ?? 0) - 0.3509) < 0.003, "DOF crecimiento de ingresos no concuerda con estados IFRS");
        assert.equal(fy.grossMargin, null, "DOF no publica gross profit: no debe estimarse");
      }
      if (item.issuer === "ASML") {
        const fy = points.find((point) => point.periodEnd === "2025-12-31");
        assert.ok(fy, "ASML ESEF original: falta FY2025");
        assert.ok(Math.abs((fy.roe ?? 0) - 0.4223) < 0.003, "ASML ESEF ROE no concuerda con IFRS");
        assert.ok(Math.abs((fy.grossMargin ?? 0) - 0.5183) < 0.003, "ASML ESEF margen bruto no concuerda con IFRS");
        assert.ok(Math.abs((fy.leverage ?? 0) - 1.298) < 0.01, "ASML ESEF apalancamiento no concuerda con IFRS");
        assert.ok(Math.abs((fy.revGrowth ?? 0) - 0.1558) < 0.003, "ASML ESEF crecimiento de ingresos no concuerda con IFRS");
      }
      console.log("ESEF_PACKAGE_LIVE", JSON.stringify({
        country: item.country, issuer: item.issuer, periods: points.length,
        points: points.map(({ periodEnd, filed, publicationEstimated, roe, grossMargin, leverage, revGrowth }) =>
          ({ periodEnd, filed, publicationEstimated, roe, grossMargin, leverage, revGrowth })),
      }));
    });
  }
});

const runDoubleUniverseIntegration = process.env.RUN_UNIVERSE_DOUBLE_INTEGRATION === "1";
test("integración real: descarga el universo completo dos veces y registra cobertura, caché y tiempos", {
  skip: !runDoubleUniverseIntegration,
}, async () => {
  for (let pass = 1; pass <= 2; pass++) {
    const started = performance.now();
    const result = await fetchConstituents();
    const elapsedMs = Math.round(performance.now() - started);
    const report = Object.fromEntries(INDEX_LABELS.map((label) => {
      const item = result.coverage[label];
      return [label, {
        count: item?.count ?? 0, provider: item?.provider ?? "Sin datos",
        cacheUsed: item?.cacheUsed ?? false, cacheAgeDays: item?.cacheAgeDays ?? null,
        error: item?.fallbackError ?? item?.error ?? null,
      }];
    }));
    console.log("UNIVERSE_DOUBLE_DOWNLOAD", JSON.stringify({ pass, elapsedMs, coverage: report }));
    assert.equal(Object.keys(result.coverage).length, INDEX_LABELS.length);
    for (const label of INDEX_LABELS) {
      const item = result.coverage[label];
      assert.ok(item, "Falta cobertura para " + label);
      if (item.cacheUsed) assert.ok(item.count >= minimumConstituentCount(label), label + " no debe quedar vacío usando caché");
    }
  }
});

test("Russell 2000 está completamente fuera del universo activo de acciones", () => {
  assert.equal(INDEX_LABELS.includes("Russell 2000" as never), false);
});

test("los mínimos de cobertura evitan validar universos parciales como índices completos", () => {
  assert.equal(minimumConstituentCount("Russell 3000"), 2000);
  assert.equal(minimumConstituentCount("Emergentes"), 450);
  assert.equal(minimumConstituentCount("Nasdaq 100"), 20);
});

test("SEC Company Facts conserva compatibilidad sin SEC_USER_AGENT configurado", () => {
  const previous = process.env.SEC_USER_AGENT;
  delete process.env.SEC_USER_AGENT;
  try {
    assert.match(secRequestHeaders()["user-agent"] ?? "", /^InversionQuant\//);
    assert.throws(() => secRequestHeaders(true), /SEC_USER_AGENT es obligatorio/);
  } finally {
    if (previous === undefined) delete process.env.SEC_USER_AGENT;
    else process.env.SEC_USER_AGENT = previous;
  }
});


test("clasificación geográfica usa pertenencia al índice, no un punto en el ticker", () => {
  assert.equal(isUsIndexMembership(JSON.stringify(["S&P 500"])), true);
  assert.equal(isUsIndexMembership(JSON.stringify(["STOXX Europe 600"])), false);
  assert.equal(isUsIndexMembership("not-json"), false);
});

test("parser iXBRL diferencia duración anual de instantáneos y excluye trimestres y segmentos",()=>{const xml=`<xbrli:xbrl>
<xbrli:context id="annual"><xbrli:entity><xbrli:identifier>1000184</xbrli:identifier></xbrli:entity><xbrli:period><xbrli:startDate>2024-01-01</xbrli:startDate><xbrli:endDate>2024-12-31</xbrli:endDate></xbrli:period></xbrli:context>
<xbrli:context id="quarter"><xbrli:entity><xbrli:identifier>1000184</xbrli:identifier></xbrli:entity><xbrli:period><xbrli:startDate>2024-10-01</xbrli:startDate><xbrli:endDate>2024-12-31</xbrli:endDate></xbrli:period></xbrli:context>
<xbrli:context id="instant"><xbrli:entity><xbrli:identifier>1000184</xbrli:identifier></xbrli:entity><xbrli:period><xbrli:instant>2024-12-31</xbrli:instant></xbrli:period></xbrli:context>
<xbrli:context id="segment"><xbrli:entity><xbrli:identifier>1000184</xbrli:identifier><xbrli:segment><xbrldi:explicitMember dimension="ifrs-full:OperatingSegmentsAxis">ifrs-full:EuropeMember</xbrldi:explicitMember></xbrli:segment></xbrli:entity><xbrli:period><xbrli:startDate>2024-01-01</xbrli:startDate><xbrli:endDate>2024-12-31</xbrli:endDate></xbrli:period></xbrli:context>
<ix:nonFraction name="ifrs-full:Revenue" contextRef="annual">1000</ix:nonFraction><ix:nonFraction name="ifrs-full:Revenue" contextRef="quarter">999</ix:nonFraction><ix:nonFraction name="ifrs-full:ProfitLoss" contextRef="annual">100</ix:nonFraction><ix:nonFraction name="ifrs-full:Equity" contextRef="instant">500</ix:nonFraction><ix:nonFraction name="ifrs-full:Liabilities" contextRef="instant">900</ix:nonFraction><ix:nonFraction name="ifrs-full:Revenue" contextRef="segment">9999</ix:nonFraction></xbrli:xbrl>`;const p=parseInlineXbrlFundamentals(xml,"2025-02-01","test","1000184");assert.equal(p.length,1);assert.equal(p[0]?.roe,0.2);assert.equal(p[0]?.leverage,1.8);assert.equal(p[0]?.revGrowth,null);});

test("parser ESEF acepta namespaces XBRL y descarta hechos dimensionales", () => {
  const xhtml = `<xbrli:xbrl>
    <xbrli:context id="consolidated">
      <xbrli:entity><xbrli:identifier>5493001KJTIIGC8Y1R12</xbrli:identifier></xbrli:entity>
      <xbrli:period><xbrli:endDate>2024-12-31</xbrli:endDate></xbrli:period>
    </xbrli:context>
    <xbrli:context id="segment">
      <xbrli:entity><xbrli:identifier>5493001KJTIIGC8Y1R12</xbrli:identifier>
        <xbrli:segment><xbrldi:explicitMember dimension="ifrs-full:OperatingSegmentsAxis">ifrs-full:EuropeMember</xbrldi:explicitMember></xbrli:segment>
      </xbrli:entity>
      <xbrli:period><xbrli:endDate>2024-12-31</xbrli:endDate></xbrli:period>
    </xbrli:context>
    <ix:nonFraction name="ifrs-full:Revenue" contextRef="consolidated" scale="3">1,250</ix:nonFraction>
    <ix:nonFraction name="ifrs-full:Revenue" contextRef="segment" scale="3">400</ix:nonFraction>
  </xbrli:xbrl>`;
  const facts = parseInlineXbrl(xhtml);
  assert.deepEqual(facts.get("Revenue"), [{ end: "2024-12-31", value: 1250000 }]);
});


test("parser N-PORT lee ticker value en elementos vacíos según el XML SEC real", () => {
  const xml = `<edgarSubmission>
    <invstOrSec>
      <name>Example Corporation</name>
      <identifiers>
        <ticker value="EXM"/>
        <other otherDesc="Internal" value="123456"/>
      </identifiers>
    </invstOrSec>
    <invstOrSec>
      <name>Second Corporation</name>
      <identifiers>
        <other otherDesc="Ticker" value="SEC2"/>
      </identifiers>
    </invstOrSec>
  </edgarSubmission>`;
  assert.deepEqual(parseNportXml(xml), [
    { symbol: "EXM", name: "Example Corporation", sector: "" },
    { symbol: "SEC2", name: "Second Corporation", sector: "" },
  ]);
});


test("parser N-PORT ignora derivados y no confunde el ticker de su subyacente", () => {
  const xml = `<root>
    <invstOrSec>
      <name>N/A</name><title>Option on Example Corp</title>
      <identifiers><ticker value="2EXM 12 C50.00"/></identifiers>
      <derivativeInfo><descRefInstrmnt><otherRefInst>
        <identifiers><ticker value="EXM"/></identifiers>
      </otherRefInst></descRefInstrmnt></derivativeInfo>
    </invstOrSec>
    <invstOrSec>
      <name>N/A</name><title>Example Corporation</title>
      <identifiers><ticker value="EXM"/></identifiers>
    </invstOrSec>
  </root>`;
  assert.deepEqual(parseNportXml(xml), [
    { symbol: "EXM", name: "Example Corporation", sector: "" },
  ]);
});


test("lee la fecha de corte declarada en la cabecera CSV oficial de iShares", () => {
  const csv = 'iShares Russell 3000 ETF\nFund Holdings as of,"Sep 21, 2026"\nInception Date,"May 22, 2000"\nTicker,Name,Asset Class\n';
  assert.equal(parseIsharesCutoffDate(csv), "2026-09-21");
  assert.equal(parseIsharesCutoffDate("Ticker,Name\nABC,Example\n"), null);
});


test("parser N-PORT normaliza clases estadounidenses para Yahoo Finance", () => {
  const xml = `<root><invstOrSec>
    <name>Example Holdings Class B</name>
    <identifiers><ticker value="EXM.B"/></identifiers>
  </invstOrSec></root>`;
  assert.equal(parseNportXml(xml)[0]?.symbol, "EXM-B");
});

const runEodhdIntegration = process.env.RUN_EODHD_LIVE_INTEGRATION === "1" && Boolean(process.env.EODHD_API_KEY?.trim());
test("integración real EODHD Fundamentals v1.1: ticker europeo", {
  skip: !runEodhdIntegration,
}, async (t) => {
  const ticker = process.env.EODHD_TEST_TICKER?.trim() || "SAN.MC";
  try {
    const points = await loadEodhdFundamentals(ticker);
    assert.ok(points.length > 0, `EODHD no devolvió estados financieros anuales para ${ticker}`);
    assert.ok(points.some((point) => point.roe != null || point.grossMargin != null || point.leverage != null || point.revGrowth != null),
      `EODHD devolvió filas sin ratios utilizables para ${ticker}`);
    assert.ok(points.every((point) => point.source === "EODHD"));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/EODHD Fundamentals HTTP 403/.test(message)) {
      t.skip("La clave no tiene acceso al Fundamentals Data Feed (HTTP 403); no se considera fallback operativo");
      return;
    }
    throw error;
  }
});
