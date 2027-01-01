import "../src/env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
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

const runEodhdIntegration = Boolean(process.env.EODHD_API_KEY?.trim());
test("integración real EODHD Fundamentals v1.1: ticker europeo", {
  skip: !runEodhdIntegration,
}, async () => {
  const ticker = process.env.EODHD_TEST_TICKER?.trim() || "SAN.MC";
  const points = await loadEodhdFundamentals(ticker);
  assert.ok(points.length > 0, `EODHD no devolvió estados financieros anuales para ${ticker}`);
  assert.ok(
    points.some((point) => point.roe != null || point.grossMargin != null || point.leverage != null || point.revGrowth != null),
    `EODHD devolvió filas sin ratios utilizables para ${ticker}`,
  );
  assert.ok(points.every((point) => point.source === "EODHD"));
});
