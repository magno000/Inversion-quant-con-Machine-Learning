import test from "node:test";
import assert from "node:assert/strict";
import { currencyForMarketSymbol, parseStooqMonthlyCsv, retryDelayMs, retryIsDue, stooqSymbolCandidates } from "../src/marketData.js";

test("Stooq ticker mapping preserves European market suffixes", () => {
  assert.deepEqual(stooqSymbolCandidates("VOD.L"), ["vod.uk"]);
  assert.deepEqual(stooqSymbolCandidates("VOD-L"), ["vod.uk"]);
  assert.deepEqual(stooqSymbolCandidates("SAP.DE"), ["sap.de"]);
  assert.deepEqual(stooqSymbolCandidates("SAN.MC"), ["san.es"]);
  assert.deepEqual(stooqSymbolCandidates("UNKNOWN.XYZ"), []);
  assert.deepEqual(stooqSymbolCandidates("AAPL"), ["aapl.us"]);
  assert.deepEqual(stooqSymbolCandidates("BRK-B"), ["brk-b.us"]);
  assert.equal(currencyForMarketSymbol("VOD-L"), "GBP");
  assert.equal(currencyForMarketSymbol("SAP.DE"), "EUR");
  assert.equal(currencyForMarketSymbol("NESN.SW"), "CHF");
  assert.equal(currencyForMarketSymbol("AAPL"), "USD");
});

test("Stooq CSV parser accepts valid monthly OHLC data and rejects invalid payloads", () => {
  const rows = ["Date,Open,High,Low,Close,Volume"];
  for (let year = 2020; year <= 2021; year++)
    for (let month = 1; month <= 12; month++)
      rows.push(year + "-" + String(month).padStart(2, "0") + "-01,10,12,9,11,100");
  const parsed = parseStooqMonthlyCsv(rows.join("\n"));
  assert.equal(Object.keys(parsed).length, 24);
  assert.equal(parsed["2021-12"], 11);
  assert.throws(() => parseStooqMonthlyCsv("<html>blocked</html>"));
});

test("retry backoff grows exponentially and is capped at seven days", () => {
  assert.equal(retryDelayMs(1), 15 * 60 * 1000);
  assert.equal(retryDelayMs(2), 30 * 60 * 1000);
  assert.equal(retryDelayMs(100), 7 * 24 * 60 * 60 * 1000);
  assert.equal(retryIsDue(new Date(10_000).toISOString(), 9_999), false);
  assert.equal(retryIsDue(new Date(10_000).toISOString(), 10_000), true);
});