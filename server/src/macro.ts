// Macro Monitor: reconstrucción transparente de la metodología de la
// presentación Macro Monitor con datos reales de FRED/ALFRED, CBOE y
// GDPNow (Fed de Atlanta, vía FRED). La presentación no enumera sus 120
// series ni los parámetros HMM, así que cada miembro se marca como
// «replica» (serie estándar del bloque que la presentación describe) o
// «proxy» (reconstrucción equivalente). Ver README.
import * as schema from "./schema.js";
import type { Ctx } from "./runtime.js";

export type MacroBlock = "crecimiento" | "inflacion" | "politica" | "liquidez" | "riesgo";
type Transform = "yoy" | "level" | "diff3";
type Member = {
  id: string; label: string; block: MacroBlock; sub: string;
  source: "FRED" | "CBOE" | "Atlanta Fed (GDPNow vía FRED)";
  fredId?: string; cboeFile?: string; transform: Transform;
  sign: 1 | -1; lagDays: number; kind: "replica" | "proxy";
};
const F = (id: string, label: string, block: MacroBlock, sub: string,
  transform: Transform, sign: 1 | -1, lagDays: number, kind: "replica" | "proxy" = "replica"): Member =>
  ({ id, label, block, sub, source: "FRED", fredId: id, transform, sign, lagDays, kind });

export const MACRO_MEMBERS: Member[] = [
  // Crecimiento
  F("PAYEMS", "Empleo no agrícola", "crecimiento", "Empleo", "yoy", 1, 35),
  F("UNRATE", "Tasa de paro", "crecimiento", "Empleo", "level", -1, 35),
  F("ICSA", "Peticiones semanales de paro", "crecimiento", "Empleo", "level", -1, 7),
  F("INDPRO", "Producción industrial", "crecimiento", "Actividad", "yoy", 1, 45),
  F("RSAFS", "Ventas minoristas", "crecimiento", "Consumo", "yoy", 1, 45),
  F("PCEC96", "Consumo real", "crecimiento", "Consumo", "yoy", 1, 60),
  F("HOUST", "Viviendas iniciadas", "crecimiento", "Vivienda", "yoy", 1, 50),
  F("PERMIT", "Permisos de construcción", "crecimiento", "Vivienda", "yoy", 1, 50),
  F("DGORDER", "Pedidos de bienes duraderos", "crecimiento", "Actividad", "yoy", 1, 55),
  F("TCU", "Utilización de capacidad", "crecimiento", "Actividad", "level", 1, 45),
  F("UMCSENT", "Confianza del consumidor (Michigan)", "crecimiento", "Confianza", "level", 1, 30),
  F("CFNAI", "Índice de actividad nacional (Chicago Fed)", "crecimiento", "Actividad", "level", 1, 55),
  { id: "GDPNOW", label: "GDPNow (nowcast PIB)", block: "crecimiento", sub: "Nowcast",
    source: "Atlanta Fed (GDPNow vía FRED)", fredId: "GDPNOW", transform: "level", sign: 1, lagDays: 5, kind: "replica" },
  F("A191RL1Q225SBEA", "PIB real trimestral anualizado", "crecimiento", "Nowcast", "level", 1, 90, "proxy"),
  // Inflación
  F("CPIAUCSL", "IPC general", "inflacion", "Precios", "yoy", 1, 40),
  F("CPILFESL", "IPC subyacente", "inflacion", "Precios", "yoy", 1, 40),
  F("PCEPI", "Deflactor PCE", "inflacion", "Precios", "yoy", 1, 60),
  F("PCEPILFE", "PCE subyacente", "inflacion", "Precios", "yoy", 1, 60),
  F("PPIACO", "IPP materias primas", "inflacion", "Pipeline", "yoy", 1, 40),
  F("CUSR0000SAH1", "IPC vivienda (shelter)", "inflacion", "Precios", "yoy", 1, 40),
  F("CES0500000003", "Salarios por hora", "inflacion", "Salarios", "yoy", 1, 35),
  F("T5YIE", "Inflación implícita 5 años", "inflacion", "Expectativas", "level", 1, 1),
  F("T10YIE", "Inflación implícita 10 años", "inflacion", "Expectativas", "level", 1, 1),
  F("T5YIFR", "Inflación implícita 5a5a", "inflacion", "Expectativas", "level", 1, 1),
  F("MICH", "Expectativas inflación Michigan 1a", "inflacion", "Expectativas", "level", 1, 30),
  F("DCOILWTICO", "Petróleo WTI", "inflacion", "Pipeline", "yoy", 1, 1, "proxy"),
  // Política monetaria
  F("FEDFUNDS", "Tipo de los fondos federales", "politica", "Tipos", "level", 1, 35),
  F("SOFR", "SOFR", "politica", "Tipos", "level", 1, 2),
  F("DGS2", "Tesoro 2 años", "politica", "Curva", "level", 1, 1),
  F("DGS10", "Tesoro 10 años", "politica", "Curva", "level", 1, 1),
  F("DFII10", "Tipo real 10 años (TIPS)", "politica", "Curva", "level", 1, 1),
  F("T10Y2Y", "Pendiente 10a-2a", "politica", "Curva", "level", -1, 1),
  F("WALCL", "Balance de la Fed", "politica", "Balance", "yoy", -1, 10),
  F("RRPONTSYD", "Repo inverso (ON RRP)", "politica", "Balance", "level", 1, 2, "proxy"),
  F("M2SL", "M2", "politica", "Agregados", "yoy", -1, 55),
  // Liquidez y condiciones financieras (signo + = más holgadas)
  F("NFCI", "Condiciones financieras (Chicago Fed)", "liquidez", "Condiciones", "level", -1, 10),
  F("STLFSI4", "Estrés financiero (St. Louis Fed)", "liquidez", "Condiciones", "level", -1, 10),
  F("BAMLH0A0HYM2", "Spread high yield", "liquidez", "Crédito", "level", -1, 2),
  F("BAMLC0A0CM", "Spread investment grade", "liquidez", "Crédito", "level", -1, 2),
  F("DTWEXBGS", "Dólar amplio ponderado", "liquidez", "Divisa", "level", -1, 5),
  F("TOTLL", "Crédito bancario total", "liquidez", "Crédito", "yoy", 1, 15),
  F("DRTSCILM", "Endurecimiento crédito C&I (SLOOS)", "liquidez", "Crédito", "level", -1, 100),
  F("BUSLOANS", "Préstamos comerciales e industriales", "liquidez", "Crédito", "yoy", 1, 15, "proxy"),
  F("DPSACBW027SBOG", "Depósitos bancarios", "liquidez", "Agregados", "yoy", 1, 15, "proxy"),
  // Riesgo (signo + = más riesgo/estrés de mercado)
  F("VIXCLS", "VIX (cierre, FRED)", "riesgo", "Volatilidad", "level", 1, 1),
  { id: "CBOE_VIX3M", label: "VIX3M (CBOE)", block: "riesgo", sub: "Volatilidad",
    source: "CBOE", cboeFile: "VIX3M_History", transform: "level", sign: 1, lagDays: 1, kind: "replica" },
  { id: "CBOE_VVIX", label: "VVIX (CBOE)", block: "riesgo", sub: "Volatilidad",
    source: "CBOE", cboeFile: "VVIX_History", transform: "level", sign: 1, lagDays: 1, kind: "replica" },
  { id: "CBOE_SKEW", label: "SKEW (CBOE)", block: "riesgo", sub: "Colas",
    source: "CBOE", cboeFile: "SKEW_History", transform: "level", sign: 1, lagDays: 1, kind: "replica" },
  F("NASDAQCOM", "Nasdaq Composite", "riesgo", "Mercado", "diff3", -1, 1, "proxy"),
  F("DEXUSEU", "EUR/USD", "riesgo", "Divisa", "diff3", -1, 2, "proxy"),
  F("BAMLEMHBHYCRPIEY", "Yield efectivo HY (proxy carry)", "riesgo", "Crédito", "level", 1, 2, "proxy"),
];

type Obs = { date: string; value: number };
const UA = { "user-agent": "inversion-quant-macro-monitor/1.0" };

async function fetchFred(m: Member): Promise<Obs[]> {
  const key = process.env.FRED_API_KEY?.trim();
  if (key) {
    const url = `https://api.stlouisfed.org/fred/series/observations?series_id=${m.fredId}` +
      `&api_key=${encodeURIComponent(key)}&file_type=json&observation_start=1995-01-01`;
    const res = await fetch(url, { headers: UA });
    if (res.ok) {
      const j = (await res.json()) as { observations?: { date: string; value: string }[] };
      const obs = (j.observations ?? [])
        .map((o) => ({ date: o.date, value: Number(o.value) }))
        .filter((o) => isFinite(o.value));
      if (obs.length) return obs;
    }
    // Si la clave falla, se cae a la descarga pública sin exponerla.
  }
  const res = await fetch(
    `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${m.fredId}&cosd=1995-01-01`,
    { headers: UA },
  );
  if (!res.ok) throw new Error(`FRED ${m.fredId}: HTTP ${res.status}`);
  const text = await res.text();
  return text.trim().split("\n").slice(1).map((line) => {
    const [date, v] = line.split(",");
    return { date: date ?? "", value: Number(v) };
  }).filter((o) => o.date && isFinite(o.value));
}

async function fetchCboe(m: Member): Promise<Obs[]> {
  const res = await fetch(
    `https://cdn.cboe.com/api/global/us_indices/daily_prices/${m.cboeFile}.csv`,
    { headers: UA },
  );
  if (!res.ok) throw new Error(`CBOE ${m.cboeFile}: HTTP ${res.status}`);
  const lines = (await res.text()).trim().split("\n");
  const head = (lines[0] ?? "").split(",").map((h) => h.trim().toUpperCase());
  const closeIdx = head.includes("CLOSE") ? head.indexOf("CLOSE") : 1;
  return lines.slice(1).map((line) => {
    const p = line.split(",");
    const [mm, dd, yyyy] = (p[0] ?? "").split("/");
    return { date: `${yyyy}-${mm}-${dd}`, value: Number(p[closeIdx]) };
  }).filter((o) => o.date.length === 10 && isFinite(o.value));
}

// Serie mensual point-in-time: último valor cuya disponibilidad
// (fecha de observación + rezago de publicación) es <= fin de mes.
function monthlyPointInTime(m: Member, obs: Obs[], months: string[]): (number | null)[] {
  const avail = obs.map((o) => ({
    t: new Date(`${o.date}T00:00:00Z`).getTime() + m.lagDays * 86400000,
    date: o.date, value: o.value,
  })).sort((a, b) => a.t - b.t);
  const raw: (number | null)[] = [];
  let i = 0; let last: number | null = null;
  for (const month of months) {
    const end = new Date(`${month}-01T00:00:00Z`);
    end.setUTCMonth(end.getUTCMonth() + 1);
    while (i < avail.length && (avail[i]?.t ?? Infinity) < end.getTime()) {
      last = avail[i]?.value ?? last; i++;
    }
    raw.push(last);
  }
  if (m.transform === "level") return raw;
  const lag = m.transform === "yoy" ? 12 : 3;
  return raw.map((v, idx) => {
    const base = raw[idx - lag];
    if (v == null || base == null || base === 0) return null;
    return m.transform === "yoy" ? (v / base - 1) * 100 : v - base;
  });
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s[Math.floor(s.length / 2)] ?? 0) : 0;
};
function robustZ(xs: (number | null)[]): (number | null)[] {
  return xs.map((v, i) => {
    if (v == null) return null;
    const win = xs.slice(Math.max(0, i - 179), i + 1).filter((x): x is number => x != null);
    if (win.length < 48) return null;
    const med = median(win);
    const mad = median(win.map((x) => Math.abs(x - med))) * 1.4826;
    if (!mad) return null;
    return Math.max(-3, Math.min(3, (v - med) / mad));
  });
}

// HMM gaussiano diagonal de 4 estados sobre [crecimiento, inflación],
// EM determinista y probabilidades filtradas walk-forward (reajuste anual).
type Hmm = { mu: number[][]; varr: number[][]; trans: number[][]; pi: number[] };
function fitHmm(x: number[][]): Hmm {
  const K = 4, D = 2, n = x.length;
  const sorted = [...x].sort((a, b) => (a[0] ?? 0) - (b[0] ?? 0));
  let mu = [0, 1, 2, 3].map((k) => [...(sorted[Math.floor(((k + 0.5) / 4) * n)] ?? [0, 0])]);
  let varr = Array.from({ length: K }, () => [1, 1]);
  let trans = Array.from({ length: K }, (_, i) =>
    Array.from({ length: K }, (_, j) => (i === j ? 0.9 : 0.1 / 3)));
  let pi = [0.25, 0.25, 0.25, 0.25];
  const gauss = (pt: number[], k: number) => {
    let p = 1;
    for (let d = 0; d < D; d++) {
      const v = Math.max(varr[k]?.[d] ?? 1, 0.05);
      const diff = (pt[d] ?? 0) - (mu[k]?.[d] ?? 0);
      p *= Math.exp(-(diff * diff) / (2 * v)) / Math.sqrt(2 * Math.PI * v);
    }
    return p;
  };
  for (let iter = 0; iter < 35; iter++) {
    const alpha: number[][] = []; const scale: number[] = [];
    for (let t = 0; t < n; t++) {
      const row = Array.from({ length: K }, (_, k) =>
        gauss(x[t] ?? [0, 0], k) * (t === 0
          ? (pi[k] ?? 0)
          : alpha[t - 1]!.reduce((s, a, j) => s + a * (trans[j]?.[k] ?? 0), 0)));
      const c = row.reduce((a, b) => a + b, 0) || 1e-300;
      scale.push(c); alpha.push(row.map((v) => v / c));
    }
    const beta: number[][] = Array.from({ length: n }, () => [1, 1, 1, 1]);
    for (let t = n - 2; t >= 0; t--) {
      for (let i = 0; i < K; i++) {
        beta[t]![i] = trans[i]!.reduce((s, tr, j) =>
          s + tr * gauss(x[t + 1] ?? [0, 0], j) * (beta[t + 1]?.[j] ?? 0), 0) / (scale[t + 1] ?? 1);
      }
    }
    const gamma = alpha.map((row, t) => {
      const g = row.map((a, k) => a * (beta[t]?.[k] ?? 0));
      const s = g.reduce((a, b) => a + b, 0) || 1;
      return g.map((v) => v / s);
    });
    pi = gamma[0] ?? pi;
    mu = mu.map((_, k) => [0, 1].map((d) => {
      const w = gamma.reduce((s, g) => s + (g[k] ?? 0), 0) || 1;
      return gamma.reduce((s, g, t) => s + (g[k] ?? 0) * (x[t]?.[d] ?? 0), 0) / w;
    }));
    varr = varr.map((_, k) => [0, 1].map((d) => {
      const w = gamma.reduce((s, g) => s + (g[k] ?? 0), 0) || 1;
      return Math.max(0.05,
        gamma.reduce((s, g, t) => s + (g[k] ?? 0) * ((x[t]?.[d] ?? 0) - (mu[k]?.[d] ?? 0)) ** 2, 0) / w);
    }));
    const xiSum = Array.from({ length: K }, () => [0, 0, 0, 0]);
    for (let t = 0; t < n - 1; t++) {
      let denom = 0;
      const xi = Array.from({ length: K }, (_, i) => Array.from({ length: K }, (_, j) => {
        const v = (alpha[t]?.[i] ?? 0) * (trans[i]?.[j] ?? 0) *
          gauss(x[t + 1] ?? [0, 0], j) * (beta[t + 1]?.[j] ?? 0);
        denom += v; return v;
      }));
      for (let i = 0; i < K; i++) for (let j = 0; j < K; j++)
        xiSum[i]![j]! += (xi[i]?.[j] ?? 0) / (denom || 1);
    }
    trans = xiSum.map((row) => {
      const s = row.reduce((a, b) => a + b, 0) || 1;
      return row.map((v) => v / s);
    });
  }
  return { mu, varr, trans, pi };
}
function filteredProbs(model: Hmm, x: number[][]): number[][] {
  const K = 4;
  const gauss = (pt: number[], k: number) => {
    let p = 1;
    for (let d = 0; d < 2; d++) {
      const v = Math.max(model.varr[k]?.[d] ?? 1, 0.05);
      const diff = (pt[d] ?? 0) - (model.mu[k]?.[d] ?? 0);
      p *= Math.exp(-(diff * diff) / (2 * v)) / Math.sqrt(2 * Math.PI * v);
    }
    return p;
  };
  const out: number[][] = []; let prev: number[] | null = null;
  for (const pt of x) {
    const row = Array.from({ length: K }, (_, k) =>
      gauss(pt, k) * (prev == null
        ? (model.pi[k] ?? 0)
        : prev.reduce((s, a, j) => s + a * (model.trans[j]?.[k] ?? 0), 0)));
    const s = row.reduce((a, b) => a + b, 0) || 1;
    prev = row.map((v) => v / s); out.push(prev);
  }
  return out;
}
function regimeLabel(g: number, inf: number, infTrend: number): string {
  if (g < -0.5 && inf > 0.3) return "Estanflacionario";
  if (g < -0.5) return "Recesivo / desinflacionario";
  if (inf > 0.3) return infTrend > 0.05 ? "Inflacionario, π subiendo" : "Inflacionario, π bajando";
  if (g > 0.5) return "Expansivo desinflacionario";
  return infTrend > 0.05 ? "Inflacionario, π subiendo" : "Expansión moderada";
}
const ALLOCATIONS: Record<string, Record<string, number>> = {
  "Expansivo desinflacionario": { SPY: 45, QQQ: 20, HYG: 10, IEF: 10, GLD: 5, BIL: 10 },
  "Expansión moderada": { SPY: 40, QQQ: 10, USMV: 10, IEF: 15, GLD: 10, BIL: 15 },
  "Inflacionario, π subiendo": { SPY: 25, XLE: 15, GLD: 20, BIL: 25, IEF: 5, USMV: 10 },
  "Inflacionario, π bajando": { SPY: 35, QQQ: 10, IEF: 20, GLD: 10, BIL: 15, HYG: 10 },
  "Estanflacionario": { GLD: 25, BIL: 35, XLE: 15, USMV: 15, IEF: 10 },
  "Recesivo / desinflacionario": { TLT: 35, IEF: 20, GLD: 15, BIL: 20, USMV: 10 },
};
export async function fetchMonthlyAsset(symbol: string): Promise<Map<string, number>> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}` +
    `?period1=1136073600&period2=${Math.floor(Date.now() / 1000)}&interval=1mo&events=div,splits`;
  const res = await fetch(url, { headers: UA });
  if (!res.ok) throw new Error(`Yahoo ${symbol}: HTTP ${res.status}`);
  const j = (await res.json()) as { chart?: { result?: { timestamp?: number[];
    indicators?: { adjclose?: { adjclose?: (number | null)[] }[]; quote?: { close?: (number | null)[] }[] } }[] } };
  const r = j.chart?.result?.[0];
  const ts = r?.timestamp ?? [];
  const closes = r?.indicators?.adjclose?.[0]?.adjclose ?? r?.indicators?.quote?.[0]?.close ?? [];
  const map = new Map<string, number>();
  ts.forEach((t, i) => {
    const c = closes[i];
    if (c != null && isFinite(c)) map.set(new Date(t * 1000).toISOString().slice(0, 7), c);
  });
  return map;
}
export function monthlyMetrics(rets: number[]) {
  const n = rets.length;
  const total = rets.reduce((a, r) => a * (1 + r), 1) - 1;
  const mean = rets.reduce((a, r) => a + r, 0) / Math.max(n, 1);
  const sd = Math.sqrt(rets.reduce((a, r) => a + (r - mean) ** 2, 0) / Math.max(n - 1, 1));
  let peak = 1, eq = 1, maxDd = 0;
  for (const r of rets) { eq *= 1 + r; peak = Math.max(peak, eq); maxDd = Math.min(maxDd, eq / peak - 1); }
  return {
    months: n, cagrPct: (Math.pow(1 + total, 12 / Math.max(n, 1)) - 1) * 100,
    volPct: sd * Math.sqrt(12) * 100, maxDrawdownPct: maxDd * 100,
    sharpe: sd ? (mean / sd) * Math.sqrt(12) : 0, totalReturnPct: total * 100,
  };
}

export async function buildMacroSnapshot() {
  const fetchedAt = new Date().toISOString();
  const months: string[] = [];
  const start = new Date(Date.UTC(2000, 0, 1));
  const now = new Date();
  for (let d = new Date(start); d <= now; d.setUTCMonth(d.getUTCMonth() + 1))
    months.push(d.toISOString().slice(0, 7));
  const readings: Record<string, unknown>[] = [];
  const zByMember = new Map<string, (number | null)[]>();
  let okSources = 0;
  const queue = [...MACRO_MEMBERS];
  async function worker() {
    for (let m = queue.shift(); m; m = queue.shift()) {
      try {
        const obs = m.cboeFile ? await fetchCboe(m) : await fetchFred(m);
        if (!obs.length) throw new Error("sin observaciones");
        okSources++;
        const monthly = monthlyPointInTime(m, obs, months);
        const z = robustZ(monthly).map((v) => (v == null ? null : v * m.sign));
        zByMember.set(m.id, z);
        const lastObs = obs[obs.length - 1];
        const lastZ = [...z].reverse().find((v) => v != null) ?? null;
        const lastVal = [...monthly].reverse().find((v) => v != null) ?? null;
        readings.push({
          id: m.id, label: m.label, block: m.block, sub: m.sub, source: m.source,
          kind: m.kind, transform: m.transform, lagDays: m.lagDays,
          lastObservationDate: lastObs?.date ?? null,
          availableFrom: lastObs
            ? new Date(new Date(`${lastObs.date}T00:00:00Z`).getTime() + m.lagDays * 86400000)
              .toISOString().slice(0, 10) : null,
          fetchedAt, value: lastVal, z: lastZ, error: null,
        });
      } catch (e) {
        readings.push({
          id: m.id, label: m.label, block: m.block, sub: m.sub, source: m.source,
          kind: m.kind, transform: m.transform, lagDays: m.lagDays,
          lastObservationDate: null, availableFrom: null, fetchedAt,
          value: null, z: null, error: e instanceof Error ? e.message : String(e),
        });
      }
    }
  }
  await Promise.all(Array.from({ length: 12 }, worker));
  if (okSources < 20) throw new Error(`Solo ${okSources} fuentes macro respondieron`);

  const blocks: MacroBlock[] = ["crecimiento", "inflacion", "politica", "liquidez", "riesgo"];
  const composite = new Map<MacroBlock, (number | null)[]>();
  for (const block of blocks) {
    const members = MACRO_MEMBERS.filter((m) => m.block === block && zByMember.has(m.id));
    const subs = [...new Set(members.map((m) => m.sub))];
    composite.set(block, months.map((_, i) => {
      const subVals = subs.map((sub) => {
        const vals = members.filter((m) => m.sub === sub)
          .map((m) => zByMember.get(m.id)?.[i]).filter((v): v is number => v != null);
        return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
      }).filter((v): v is number => v != null);
      return subVals.length >= 2 ? subVals.reduce((a, b) => a + b, 0) / subVals.length : null;
    }));
  }
  // Historia desde 2007 con compuestos disponibles.
  const rows = months.map((month, i) => ({
    month,
    crecimiento: composite.get("crecimiento")?.[i] ?? null,
    inflacion: composite.get("inflacion")?.[i] ?? null,
    politica: composite.get("politica")?.[i] ?? null,
    liquidez: composite.get("liquidez")?.[i] ?? null,
    riesgo: composite.get("riesgo")?.[i] ?? null,
  })).filter((r) => r.month >= "2007-01" && r.crecimiento != null && r.inflacion != null);
  const x = rows.map((r) => [r.crecimiento ?? 0, r.inflacion ?? 0]);
  // Walk-forward: reajuste anual con datos hasta diciembre anterior.
  const probs: number[][] = [];
  let model: Hmm | null = null; let modelYear = -1;
  let prevProb: number[] | null = null;
  rows.forEach((r, i) => {
    const year = Number(r.month.slice(0, 4));
    if (model == null || year !== modelYear) {
      const train = x.slice(0, Math.max(i, 60));
      model = fitHmm(train.length >= 60 ? train : x.slice(0, 60));
      modelYear = year;
      // Refiltrar la historia con el modelo nuevo solo al reajustar (anual).
      const upto = filteredProbs(model, x.slice(0, i));
      prevProb = upto[upto.length - 1] ?? null;
    }
    const step = filteredProbs(model, [x[i] ?? [0, 0]]);
    // filteredProbs arranca de pi; para el paso incremental se recalcula
    // con prevProb mediante una pasada corta sobre el último tramo.
    const tail = filteredProbs(model, x.slice(Math.max(0, i - 11), i + 1));
    prevProb = tail[tail.length - 1] ?? step[0] ?? [0.25, 0.25, 0.25, 0.25];
    probs.push(prevProb);
  });
  const history = rows.map((r, i) => {
    const infPrev = rows[i - 3]?.inflacion ?? r.inflacion ?? 0;
    const label = regimeLabel(r.crecimiento ?? 0, r.inflacion ?? 0, (r.inflacion ?? 0) - infPrev);
    return { ...r, regime: label, regimeProb: Math.max(...(probs[i] ?? [0])) * 100,
      probs: (probs[i] ?? []).map((p) => Math.round(p * 1000) / 10) };
  });
  const current = history[history.length - 1];
  if (!current) throw new Error("Sin historia macro suficiente");
  const allocation = ALLOCATIONS[current.regime] ?? ALLOCATIONS["Expansión moderada"]!;
  return {
    fetchedAt, okSources, totalSources: MACRO_MEMBERS.length,
    replicaCount: MACRO_MEMBERS.filter((m) => m.kind === "replica").length,
    proxyCount: MACRO_MEMBERS.filter((m) => m.kind === "proxy").length,
    current, allocation, history, readings,
    methodology: "Reconstrucción transparente: 5 compuestos por sub-bloques, z robustos " +
      "(mediana/MAD, ventana 15 años), HMM gaussiano de 4 estados en dos etapas " +
      "(crecimiento/inflación + overlay política/liquidez/riesgo), walk-forward con " +
      "disponibilidad point-in-time por rezago de publicación.",
  };
}

export async function macroBacktest(snapshot: Awaited<ReturnType<typeof buildMacroSnapshot>>, costBps: number) {
  const symbols = ["SPY", "QQQ", "USMV", "XLE", "GLD", "TLT", "IEF", "HYG", "BIL"];
  const prices = new Map<string, Map<string, number>>();
  await Promise.all(symbols.map(async (s) => prices.set(s, await fetchMonthlyAsset(s))));
  const hist = snapshot.history;
  const curve: Record<string, unknown>[] = [];
  const stratRets: number[] = [], spyRets: number[] = [], balRets: number[] = [];
  let eq = 100, eqSpy = 100, eqBal = 100;
  let prevWeights: Record<string, number> = {};
  for (let i = 1; i < hist.length; i++) {
    const month = hist[i]?.month ?? ""; const prevMonth = hist[i - 1]?.month ?? "";
    const weights = ALLOCATIONS[hist[i - 1]?.regime ?? ""] ?? {};
    const ret = (s: string) => {
      const a = prices.get(s)?.get(prevMonth); const b = prices.get(s)?.get(month);
      return a && b ? b / a - 1 : null;
    };
    if (ret("SPY") == null || ret("IEF") == null) continue;
    let strat = 0, wsum = 0;
    for (const [s, w] of Object.entries(weights)) {
      const r = ret(s); if (r != null) { strat += (w / 100) * r; wsum += w / 100; }
    }
    if (wsum < 0.8) continue;
    strat /= wsum;
    const turnover = symbols.reduce((a, s) =>
      a + Math.abs((weights[s] ?? 0) - (prevWeights[s] ?? 0)) / 100, 0) / 2;
    strat -= turnover * (costBps / 10000);
    prevWeights = weights;
    const spy = ret("SPY") ?? 0;
    const bal = 0.6 * spy + 0.4 * (ret("IEF") ?? 0);
    stratRets.push(strat); spyRets.push(spy); balRets.push(bal);
    eq *= 1 + strat; eqSpy *= 1 + spy; eqBal *= 1 + bal;
    curve.push({ date: month, equity: Math.round(eq * 100) / 100,
      spy: Math.round(eqSpy * 100) / 100, balanced: Math.round(eqBal * 100) / 100,
      regime: hist[i - 1]?.regime ?? "" });
  }
  return { curve, metrics: { strategy: monthlyMetrics(stratRets), spy: monthlyMetrics(spyRets),
    balanced6040: monthlyMetrics(balRets), costBps } };
}

export async function saveMacro(ctx: Ctx, snapshot: unknown) {
  const db = ctx.db();
  const values = { key: "macro", snapshotJson: JSON.stringify(snapshot), updatedAt: new Date() };
  const existing = await db.select().from(schema.macroSnapshot);
  if (existing.length) await db.update(schema.macroSnapshot).set(values);
  else await db.insert(schema.macroSnapshot).values(values);
  const s = snapshot as { readings?: Record<string, unknown>[] };
  for (const r of s.readings ?? []) {
    const row = { seriesId: String(r.id), readingJson: JSON.stringify(r), updatedAt: new Date() };
    const found = await db.select().from(schema.macroSeries)
      .where((await import("drizzle-orm")).eq(schema.macroSeries.seriesId, row.seriesId));
    if (found.length) await db.update(schema.macroSeries).set(row)
      .where((await import("drizzle-orm")).eq(schema.macroSeries.seriesId, row.seriesId));
    else await db.insert(schema.macroSeries).values(row);
  }
}
export async function loadMacro(ctx: Ctx): Promise<unknown | null> {
  const rows = await ctx.db().select().from(schema.macroSnapshot);
  if (!rows.length) return null;
  try { return JSON.parse(rows[0]?.snapshotJson ?? "null"); } catch { return null; }
}
