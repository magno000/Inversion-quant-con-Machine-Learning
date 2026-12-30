import type { State } from "./api";

export type { State };
export type Instrument = State["instruments"][number];
export type Strategy = State["strategies"][number];
export type Run = State["runs"][number];
export type Experiment = State["experiments"][number];
export type Model = State["models"][number];

export const fmtPct = (v: number | null | undefined, digits = 1) =>
  v == null || !isFinite(v) ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(digits).replace(".", ",")} %`;
export const fmtNum = (v: number | null | undefined, digits = 2) =>
  v == null || !isFinite(v)
    ? "—"
    : v.toLocaleString("es-ES", { minimumFractionDigits: digits, maximumFractionDigits: digits });
export const fmtDate = (iso: string | null | undefined) => {
  if (!iso) return "—";
  const d = new Date(iso.length <= 10 ? `${iso}T00:00:00` : iso);
  return d.toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric" });
};
export const fmtDateTime = (iso: string | null | undefined) => {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("es-ES", {
    day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
    timeZone: "Europe/Madrid",
  });
};

export type Signals = {
  last: number;
  lastDate: string;
  ma10: number;
  ma40: number;
  trend: "alcista" | "neutral" | "bajista";
  mom13: number;
  mom26: number;
  mom52: number;
  vol13: number;
  drawdown52: number;
  rsi: number;
  score: number; // -3..3 resumen transparente de reglas
};

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const stdev = (xs: number[]) => {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1));
};

export function computeSignals(inst: Instrument): Signals | null {
  const pts = inst.quote?.history ?? [];
  if (pts.length < 55) return null;
  const closes = pts.map((p) => p.close);
  const last = closes[closes.length - 1] ?? 0;
  const ma = (n: number) => mean(closes.slice(-n));
  const ma10 = ma(10);
  const ma40 = ma(40);
  const mom = (n: number) => {
    const base = closes[closes.length - 1 - n];
    return base ? (last / base - 1) * 100 : 0;
  };
  const weekly = closes.slice(1).map((c, i) => c / (closes[i] ?? c) - 1);
  const vol13 = stdev(weekly.slice(-13)) * Math.sqrt(52) * 100;
  const high52 = Math.max(...closes.slice(-52));
  const drawdown52 = high52 > 0 ? (last / high52 - 1) * 100 : 0;
  let gains = 0, losses = 0;
  for (const r of weekly.slice(-14)) {
    if (r > 0) gains += r;
    else losses -= r;
  }
  const rsi = losses === 0 ? 100 : 100 - 100 / (1 + gains / losses);
  const trend = last > ma40 && ma10 > ma40 ? "alcista" : last < ma40 && ma10 < ma40 ? "bajista" : "neutral";
  let score = 0;
  score += last > ma40 ? 1 : -1;
  score += ma10 > ma40 ? 1 : -1;
  score += mom(26) > 0 ? 1 : -1;
  return {
    last, lastDate: pts[pts.length - 1]?.date ?? "",
    ma10, ma40, trend,
    mom13: mom(13), mom26: mom(26), mom52: mom(52),
    vol13, drawdown52, rsi, score,
  };
}

export type RegimeComponent = {
  name: string;
  reading: string;
  score: number; // -2..2, positivo = viento a favor del riesgo
  detail: string;
};

export function regimeProxy(instruments: Instrument[]): {
  components: RegimeComponent[];
  score: number;
  label: string;
  breadth: number | null;
} {
  const sig = new Map<string, Signals>();
  for (const i of instruments) {
    const s = computeSignals(i);
    if (s) sig.set(i.symbol, s);
  }
  const clamp = (v: number) => Math.max(-2, Math.min(2, v));
  const comps: RegimeComponent[] = [];
  const spy = sig.get("SPY");
  if (spy) {
    comps.push({
      name: "Tendencia bursátil",
      reading: spy.trend,
      score: clamp(spy.score * 0.7),
      detail: `SPY ${spy.last > spy.ma40 ? "sobre" : "bajo"} su media de 40 semanas · momentum 26s ${fmtPct(spy.mom26)}`,
    });
  }
  const hyg = sig.get("HYG");
  const lqd = sig.get("LQD");
  if (hyg && lqd) {
    const rel = hyg.mom13 - lqd.mom13;
    comps.push({
      name: "Crédito",
      reading: rel > 0.5 ? "apetito por riesgo" : rel < -0.5 ? "aversión" : "neutral",
      score: clamp(rel),
      detail: `HYG frente a LQD a 13 semanas: ${fmtPct(rel)}`,
    });
  }
  const vixy = sig.get("VIXY");
  if (vixy) {
    comps.push({
      name: "Volatilidad",
      reading: vixy.mom13 < -5 ? "en calma" : vixy.mom13 > 10 ? "en tensión" : "estable",
      score: clamp(-vixy.mom13 / 8),
      detail: `VIXY (futuros VIX) 13s ${fmtPct(vixy.mom13)} · vol. realizada SPY ${spy ? fmtNum(spy.vol13, 0) : "—"} %`,
    });
  }
  const uup = sig.get("UUP");
  if (uup) {
    comps.push({
      name: "Dólar",
      reading: uup.mom13 < -1 ? "débil (viento a favor)" : uup.mom13 > 1 ? "fuerte (freno)" : "estable",
      score: clamp(-uup.mom13 / 1.5),
      detail: `UUP 13s ${fmtPct(uup.mom13)} · 26s ${fmtPct(uup.mom26)}`,
    });
  }
  const tlt = sig.get("TLT");
  if (tlt) {
    comps.push({
      name: "Tipos largos",
      reading: tlt.mom13 > 2 ? "tipos bajando" : tlt.mom13 < -2 ? "tipos subiendo" : "estables",
      score: clamp(tlt.mom13 / 3),
      detail: `TLT 13s ${fmtPct(tlt.mom13)} (precio de bonos largos, inverso a la rentabilidad)`,
    });
  }
  const uso = sig.get("USO");
  const gld = sig.get("GLD");
  if (uso && gld) {
    const m = (uso.mom13 + gld.mom13) / 2;
    comps.push({
      name: "Materias primas",
      reading: m > 3 ? "impulso inflacionario" : m < -3 ? "presión a la baja" : "sin impulso claro",
      score: clamp(-Math.abs(m) / 4 + (uso.mom13 > 0 ? 0.3 : -0.3)),
      detail: `Petróleo 13s ${fmtPct(uso.mom13)} · oro 13s ${fmtPct(gld.mom13)}`,
    });
  }
  const score = comps.length ? mean(comps.map((c) => c.score)) : 0;
  const label =
    score > 0.9 ? "Risk-on" :
    score > 0.35 ? "Constructivo" :
    score > -0.35 ? "Neutral / mixto" :
    score > -0.9 ? "Defensivo" : "Estrés";
  const equity = instruments.filter((i) => ["Índices", "Factores", "Sectores"].includes(i.grp));
  const withSig = equity.map((i) => sig.get(i.symbol)).filter(Boolean) as Signals[];
  const breadth = withSig.length
    ? (withSig.filter((s) => s.last > s.ma40).length / withSig.length) * 100
    : null;
  return { components: comps, score, label, breadth };
}

export function weeklyReturns(inst: Instrument): { date: string; r: number }[] {
  const pts = inst.quote?.history ?? [];
  return pts.slice(1).map((p, i) => ({
    date: p.date,
    r: p.close / (pts[i]?.close ?? p.close) - 1,
  }));
}

export const RULE_LABELS: Record<string, string> = {
  trend: "Seguimiento de tendencia",
  momentum: "Momentum relativo + absoluto",
  mean_reversion: "Reversión a la media (RSI)",
  vol_target: "Volatilidad objetivo",
  risk_parity: "Paridad de riesgo (inversa a la vol.)",
};

export const STATUS_LABELS: Record<string, string> = {
  idea: "Idea",
  en_prueba: "En prueba",
  validada: "Validada",
  descartada: "Descartada",
  en_seguimiento: "En seguimiento",
  en_curso: "En curso",
  en_validacion: "En validación",
  concluido: "Concluido",
  prototipo: "Prototipo",
  retirado: "Retirado",
  pendiente: "Pendiente",
  leyendo: "Leyendo",
  leido: "Leído",
  releyendo: "Releyendo",
};
