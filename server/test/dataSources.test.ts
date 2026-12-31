import test from "node:test";
import assert from "node:assert/strict";
import {
  buildProviderMetadata,
  filterPointInTime,
  parseNportXml,
  withFallback,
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

test("filtro point-in-time excluye datos publicados después de la fecha de evaluación", () => {
  const points = [
    { filed: "2024-03-01", value: 1 },
    { filed: "2024-06-01", value: 2 },
    { filed: "2024-09-01", value: 3 },
  ];
  assert.deepEqual(filterPointInTime(points, "2024-06-30").map((point) => point.value), [1, 2]);
});

test("metadatos separan fecha de corte, publicación y retardo respecto al corte", () => {
  const metadata = buildProviderMetadata("SEC N-PORT", "2024-06-30", "2024-08-29", new Date("2024-09-10T00:00:00Z"));
  assert.equal(metadata.provider, "SEC N-PORT");
  assert.equal(metadata.cutoffDate, "2024-06-30");
  assert.equal(metadata.publicationDate, "2024-08-29");
  assert.equal(metadata.delayDays, 72);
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
