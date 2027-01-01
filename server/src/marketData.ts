/**
 * Proveedores públicos de históricos mensuales y política de reintentos.
 * Stooq se usa como descarga CSV pública solo cuando el mercado tiene un sufijo conocido.
 */
export const STOOQ_SUFFIX_BY_YAHOO: Record<string, string> = {
  L: "uk", DE: "de", PA: "fr", MC: "es", MI: "it", AS: "nl",
  SW: "ch", ST: "se", CO: "dk", OL: "no", HE: "fi", WA: "pl",
  BR: "be", IR: "ie", LS: "pt", AT: "gr", VI: "at",
};
export const YAHOO_MARKET_CURRENCY: Record<string, string> = {
  L: "GBP", DE: "EUR", PA: "EUR", MC: "EUR", MI: "EUR", AS: "EUR",
  SW: "CHF", ST: "SEK", CO: "DKK", OL: "NOK", HE: "EUR", WA: "PLN",
  BR: "EUR", IR: "EUR", LS: "EUR", AT: "EUR", VI: "EUR",
};
export function currencyForMarketSymbol(symbol: string): string | null {
  const normalized = symbol.trim().toUpperCase();
  const match = normalized.match(/^[A-Z0-9-]+[.-]([A-Z]{1,3})$/);
  if (match) return YAHOO_MARKET_CURRENCY[match[1] ?? ""] ?? null;
  return /^[A-Z0-9-]+$/.test(normalized) ? "USD" : null;
}
export function stooqSymbolCandidates(symbol: string): string[] {
  const normalized = symbol.trim().toUpperCase();
  const match = normalized.match(/^([A-Z0-9-]+)[.-]([A-Z]{1,3})$/);
  if (match) {
    const suffix = STOOQ_SUFFIX_BY_YAHOO[match[2] ?? ""];
    if (suffix) return [`${(match[1] ?? "").toLowerCase()}.${suffix}`];
    if (normalized.includes(".")) return [];
  }
  if (/^[A-Z0-9-]+$/.test(normalized)) return [normalized.toLowerCase() + ".us"];
  return [];
}
export function parseStooqMonthlyCsv(csv: string): Record<string, number> {
  const lines = csv.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  if (!/^Date,Open,High,Low,Close(?:,Volume)?$/i.test(lines[0] ?? ""))
    throw new Error("Stooq no devolvió CSV OHLC reconocible");
  const prices: Record<string, number> = {};
  for (const line of lines.slice(1)) {
    const [date, , , , rawClose] = line.split(",");
    const close = Number(rawClose);
    if (/^\d{4}-\d{2}-\d{2}$/.test(date ?? "") && Number.isFinite(close) && close > 0)
      prices[(date ?? "").slice(0, 7)] = close;
  }
  if (Object.keys(prices).length < 24) throw new Error("Stooq: histórico mensual insuficiente");
  return prices;
}
export function retryDelayMs(attempt: number): number {
  const safeAttempt = Math.max(1, Math.floor(attempt));
  return Math.min(7 * 24 * 60 * 60 * 1000, 15 * 60 * 1000 * (2 ** Math.min(10, safeAttempt - 1)));
}
export function retryIsDue(nextRetryAt: string | null | undefined, now = Date.now()): boolean {
  if (!nextRetryAt) return true;
  const parsed = Date.parse(nextRetryAt);
  return !Number.isFinite(parsed) || parsed <= now;
}
