// Fase 4: Random Forest propio (árboles CART con variables binned) +
// optimización bayesiana GP-EI de hiperparámetros, entrenamiento
// walk-forward anual con purga y recalibración Platt. Ranking mensual de
// acciones por probabilidad de retorno positivo el mes siguiente.
import * as schema from "./schema.js";
import type { Ctx } from "./runtime.js";
import { fetchMonthlyAsset, monthlyMetrics } from "./macro.js";
import type { FundamentalPoint } from "./universe.js";

export type ForestParams = {
  minYears: number; topN: number; costBps: number;
  backtestYears: number; boTrials: number;
};
export const FOREST_DEFAULTS: ForestParams = {
  minYears: 6, topN: 20, costBps: 10, backtestYears: 8, boTrials: 12,
};
export const FEATURE_LABELS = [
  "Retorno 1m", "Retorno 3m", "Retorno 6m", "Retorno 12m", "Momentum 12-1m",
  "Volatilidad 3m", "Volatilidad 6m", "Volatilidad 12m", "Vol. bajista 6m",
  "Caída máxima 12m", "Distancia MA6", "Distancia MA12", "Beta vs SPY 24m",
  "Correlación SPY 24m", "Retorno relativo 6m", "Retorno relativo 12m",
  "Asimetría 12m", "Peor mes 12m", "Meses positivos 12m",
  "ROE (fundamentales point-in-time)", "Margen bruto (fundamentales point-in-time)", "Apalancamiento (fundamentales point-in-time)", "Crecimiento ingresos (fundamentales point-in-time)",
];
const D = FEATURE_LABELS.length;
const mean = (xs: number[]) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
const sd = (xs: number[]) => xs.length < 2 ? 0 :
  Math.sqrt(xs.reduce((a, b) => a + (b - mean(xs)) ** 2, 0) / (xs.length - 1));
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const round = (v: number, d = 4) => Math.round(v * 10 ** d) / 10 ** d;
// RNG determinista (mulberry32) para reproducibilidad.
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Stock = {
  symbol: string; name: string; indices: string[]; sector: string;
  currency: string | null; prices: Record<string, number>;
  fundamentals: FundamentalPoint[];
};
type Sample = { stock: number; monthIdx: number; x: number[]; y: number };

function buildSamples(stocks: Stock[], months: string[], spyRet: (number | null)[],
  minMonths: number) {
  const samplesByMonth = new Map<number, Sample[]>();
  stocks.forEach((st, si) => {
    const closes = months.map((m) => st.prices[m] ?? null);
    const rets = closes.map((c, i) => {
      const prev = closes[i - 1];
      return c != null && prev != null && prev > 0 ? c / prev - 1 : null;
    });
    let history = 0;
    for (let t = 0; t < months.length; t++) {
      if (closes[t] != null) history++;
      if (t < 24 || history < minMonths) continue;
      const window = rets.slice(t - 11, t + 1);
      if (window.some((r) => r == null)) continue;
      const w = window as number[];
      const cum = (k: number) => w.slice(-k).reduce((a, r) => a * (1 + r), 1) - 1;
      const spyW = spyRet.slice(t - 11, t + 1);
      const spyCum = (k: number) => spyW.slice(-k)
        .reduce((a: number, r) => a * (1 + (r ?? 0)), 1) - 1;
      const closes12 = closes.slice(t - 11, t + 1) as number[];
      let peak = closes12[0] ?? 1, maxDd = 0;
      for (const c of closes12) { peak = Math.max(peak, c); maxDd = Math.min(maxDd, c / peak - 1); }
      const betaWindow = rets.slice(t - 23, t + 1);
      const spyBeta = spyRet.slice(t - 23, t + 1);
      const pairs = betaWindow.map((r, i) => [r, spyBeta[i]] as const)
        .filter(([a, b]) => a != null && b != null) as [number, number][];
      const ma = mean(pairs.map((p) => p[0])), mb = mean(pairs.map((p) => p[1]));
      const cov = mean(pairs.map(([a, b]) => (a - ma) * (b - mb)));
      const varB = mean(pairs.map(([, b]) => (b - mb) ** 2));
      const varA = mean(pairs.map(([a]) => (a - ma) ** 2));
      const m12 = mean(w), s12 = sd(w) || 1e-9;
      const monthEnd = `${months[t]}-31`;
      const fund = [...st.fundamentals].reverse().find((f) => f.filed <= monthEnd);
      const x = [
        w[11] ?? 0, cum(3), cum(6), cum(12), cum(12) - (w[11] ?? 0),
        sd(w.slice(-3)) * Math.sqrt(12), sd(w.slice(-6)) * Math.sqrt(12),
        s12 * Math.sqrt(12),
        sd(w.slice(-6).filter((r) => r < 0).concat([0])) * Math.sqrt(12),
        maxDd,
        (closes[t] ?? 0) / mean(closes12.slice(-6)) - 1,
        (closes[t] ?? 0) / mean(closes12) - 1,
        varB > 0 ? cov / varB : 1,
        varA > 0 && varB > 0 ? cov / Math.sqrt(varA * varB) : 0,
        cum(6) - spyCum(6), cum(12) - spyCum(12),
        mean(w.map((r) => ((r - m12) / s12) ** 3)),
        Math.min(...w), w.filter((r) => r > 0).length / 12,
        fund?.roe ?? NaN, fund?.grossMargin ?? NaN,
        fund?.leverage ?? NaN, fund?.revGrowth ?? NaN,
      ].map((v) => isFinite(v) ? clamp(v, -5, 5) : NaN);
      const next = rets[t + 1];
      const sample: Sample = { stock: si, monthIdx: t, x, y: next == null ? -1 : next > 0 ? 1 : 0 };
      const arr = samplesByMonth.get(t) ?? [];
      arr.push(sample);
      samplesByMonth.set(t, arr);
    }
  });
  return samplesByMonth;
}

// ---------- Random Forest binned ----------
type Hyper = { trees: number; depth: number; mtry: number; minLeaf: number; sampleFrac: number };
type Node = { prob: number; feature?: number; bin?: number; left?: Node; right?: Node };
type Forest = { trees: Node[]; edges: number[][]; importance: number[]; hyper: Hyper };

function binEdges(samples: Sample[]): number[][] {
  return Array.from({ length: D }, (_, j) => {
    const vals = samples.map((s) => s.x[j] ?? NaN).filter(isFinite).sort((a, b) => a - b);
    if (!vals.length) return [];
    return Array.from({ length: 15 }, (_, k) =>
      vals[Math.floor(((k + 1) / 16) * vals.length)] ?? 0);
  });
}
const toBin = (v: number, edges: number[]) => {
  if (!isFinite(v)) return 16; // bin de ausentes
  let b = 0;
  while (b < edges.length && v > (edges[b] ?? Infinity)) b++;
  return b;
};
function trainForest(samples: Sample[], hyper: Hyper, seed: number): Forest {
  const rand = rng(seed);
  const edges = binEdges(samples);
  const Xb = samples.map((s) => s.x.map((v, j) => toBin(v, edges[j] ?? [])));
  const y = samples.map((s) => s.y);
  const importance = new Array<number>(D).fill(0);
  const trees: Node[] = [];
  const build = (idx: number[], depth: number): Node => {
    const pos = idx.reduce((a, i) => a + (y[i] ?? 0), 0);
    const prob = idx.length ? pos / idx.length : 0.5;
    if (depth >= hyper.depth || idx.length < hyper.minLeaf * 2 || pos === 0 || pos === idx.length)
      return { prob };
    const feats = new Set<number>();
    while (feats.size < Math.min(hyper.mtry, D)) feats.add(Math.floor(rand() * D));
    let bestGain = 0, bestF = -1, bestBin = -1;
    const parentImp = prob * (1 - prob);
    for (const f of feats) {
      const counts = new Array<number>(17).fill(0);
      const positives = new Array<number>(17).fill(0);
      for (const i of idx) {
        const b = Xb[i]?.[f] ?? 16;
        counts[b] = (counts[b] ?? 0) + 1;
        positives[b] = (positives[b] ?? 0) + (y[i] ?? 0);
      }
      let leftN = 0, leftPos = 0;
      for (let b = 0; b < 16; b++) {
        leftN += counts[b] ?? 0; leftPos += positives[b] ?? 0;
        const rightN = idx.length - leftN, rightPos = pos - leftPos;
        if (leftN < hyper.minLeaf || rightN < hyper.minLeaf) continue;
        const pl = leftPos / leftN, pr = rightPos / rightN;
        const gain = parentImp -
          (leftN / idx.length) * pl * (1 - pl) -
          (rightN / idx.length) * pr * (1 - pr);
        if (gain > bestGain) { bestGain = gain; bestF = f; bestBin = b; }
      }
    }
    if (bestF < 0) return { prob };
    importance[bestF] = (importance[bestF] ?? 0) + bestGain * idx.length;
    const left = idx.filter((i) => (Xb[i]?.[bestF] ?? 16) <= bestBin);
    const right = idx.filter((i) => (Xb[i]?.[bestF] ?? 16) > bestBin);
    return { prob, feature: bestF, bin: bestBin,
      left: build(left, depth + 1), right: build(right, depth + 1) };
  };
  for (let t = 0; t < hyper.trees; t++) {
    const n = Math.floor(samples.length * hyper.sampleFrac);
    const idx = Array.from({ length: n }, () => Math.floor(rand() * samples.length));
    trees.push(build(idx, 0));
  }
  const tot = importance.reduce((a, b) => a + b, 0) || 1;
  return { trees, edges, importance: importance.map((v) => v / tot), hyper };
}
function predictForest(f: Forest, x: number[]): number {
  const xb = x.map((v, j) => toBin(v, f.edges[j] ?? []));
  let sum = 0;
  for (const tree of f.trees) {
    let node = tree;
    while (node.feature != null && node.left && node.right)
      node = (xb[node.feature] ?? 16) <= (node.bin ?? 0) ? node.left : node.right;
    sum += node.prob;
  }
  return f.trees.length ? sum / f.trees.length : 0.5;
}
const logLoss = (probs: number[], y: number[]) =>
  mean(probs.map((p, i) => {
    const q = clamp(p, 1e-6, 1 - 1e-6);
    return -((y[i] ?? 0) * Math.log(q) + (1 - (y[i] ?? 0)) * Math.log(1 - q));
  }));

// ---------- Optimización bayesiana GP-EI ----------
function bayesianOptimize(objective: (h: Hyper) => number, trials: number, seed: number) {
  const rand = rng(seed);
  // Espacio normalizado [0,1]^4: depth, mtry, minLeaf, sampleFrac.
  const decode = (u: number[]): Hyper => ({
    trees: 60,
    depth: Math.round(3 + (u[0] ?? 0) * 7),
    mtry: Math.round(2 + (u[1] ?? 0) * 10),
    minLeaf: Math.round(10 + (u[2] ?? 0) * 190),
    sampleFrac: 0.4 + (u[3] ?? 0) * 0.6,
  });
  const X: number[][] = [], Y: number[] = [];
  const history: { hyper: Hyper; score: number }[] = [];
  const evalAt = (u: number[]) => {
    const hyper = decode(u);
    const score = objective(hyper);
    X.push(u); Y.push(score); history.push({ hyper, score });
    return score;
  };
  const initial = Math.min(4, trials);
  for (let i = 0; i < initial; i++) evalAt([rand(), rand(), rand(), rand()]);
  const kernel = (a: number[], b: number[]) =>
    Math.exp(-a.reduce((s, v, j) => s + ((v - (b[j] ?? 0)) / 0.35) ** 2, 0) / 2);
  for (let t = initial; t < trials; t++) {
    // GP con inversión por eliminación gaussiana (n pequeño).
    const n = X.length;
    const muY = mean(Y), sdY = sd(Y) || 1;
    const yz = Y.map((v) => (v - muY) / sdY);
    const K = X.map((a) => X.map((b) => kernel(a, b) + 0));
    for (let i = 0; i < n; i++) K[i]![i] = (K[i]?.[i] ?? 0) + 0.05;
    const A = K.map((row, i) => [...row, yz[i] ?? 0]);
    for (let c = 0; c < n; c++) {
      let piv = c;
      for (let r = c + 1; r < n; r++)
        if (Math.abs(A[r]?.[c] ?? 0) > Math.abs(A[piv]?.[c] ?? 0)) piv = r;
      [A[c], A[piv]] = [A[piv]!, A[c]!];
      const d = A[c]?.[c] || 1e-9;
      for (let r = 0; r < n; r++) {
        if (r === c) continue;
        const factor = (A[r]?.[c] ?? 0) / d;
        for (let k = c; k <= n; k++) A[r]![k] = (A[r]?.[k] ?? 0) - factor * (A[c]?.[k] ?? 0);
      }
    }
    const alpha = A.map((row, i) => (row[n] ?? 0) / (row[i] || 1e-9));
    const best = Math.min(...Y);
    let bestU = [rand(), rand(), rand(), rand()], bestEI = -Infinity;
    for (let c = 0; c < 400; c++) {
      const u = [rand(), rand(), rand(), rand()];
      const ks = X.map((x) => kernel(u, x));
      const mu = muY + sdY * ks.reduce((s, v, i) => s + v * (alpha[i] ?? 0), 0);
      const varr = Math.max(0.01, 1 - ks.reduce((s, v) => s + v * v, 0) / n);
      const sigma = sdY * Math.sqrt(varr);
      const z = (best - mu) / Math.max(sigma, 1e-9);
      const cdf = 0.5 * (1 + Math.tanh(z / Math.sqrt(2)));
      const pdf = Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI);
      const ei = (best - mu) * cdf + sigma * pdf;
      if (ei > bestEI) { bestEI = ei; bestU = u; }
    }
    evalAt(bestU);
  }
  const bestIdx = Y.indexOf(Math.min(...Y));
  return { best: history[bestIdx]?.hyper ?? decode([0.5, 0.5, 0.5, 0.5]), history };
}
function platt(probs: number[], y: number[]) {
  if (probs.length < 200) return (p: number) => p;
  // Ajuste 1D por descenso de gradiente sobre logit(p).
  let a = 1, b = 0;
  const xs = probs.map((p) => Math.log(clamp(p, 1e-6, 1 - 1e-6) /
    (1 - clamp(p, 1e-6, 1 - 1e-6))));
  for (let iter = 0; iter < 200; iter++) {
    let ga = 0, gb = 0;
    xs.forEach((x, i) => {
      const p = 1 / (1 + Math.exp(-(a * x + b)));
      const err = p - (y[i] ?? 0);
      ga += err * x; gb += err;
    });
    a -= 0.1 * ga / xs.length; b -= 0.1 * gb / xs.length;
  }
  return (p: number) => 1 / (1 + Math.exp(-(a *
    Math.log(clamp(p, 1e-6, 1 - 1e-6) / (1 - clamp(p, 1e-6, 1 - 1e-6))) + b)));
}
function subsample(samples: Sample[], max: number, seed: number): Sample[] {
  if (samples.length <= max) return samples;
  const rand = rng(seed);
  const idx = samples.map((_, i) => i);
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [idx[i], idx[j]] = [idx[j]!, idx[i]!];
  }
  return idx.slice(0, max).map((i) => samples[i]!).filter(Boolean);
}

export type ForestProgress = { phase: string; year: number; completedYears: number; totalYears: number; message: string };
export type ForestExecution = {
  onProgress?: (progress: ForestProgress) => Promise<void>;
  isCancelled?: () => boolean;
};
export async function runForest(ctx: Ctx, p: ForestParams, execution: ForestExecution = {}) {
  const db = ctx.db();
  const rows = await db.select().from(schema.stockData);
  const stocks: Stock[] = rows.filter((r) => r.priceStatus === "ok").map((r) => ({
    symbol: r.symbol, name: r.name, sector: r.sector, currency: r.currency,
    indices: (() => { try { return JSON.parse(r.indicesJson) as string[]; } catch { return []; } })(),
    prices: (() => { try { return JSON.parse(r.pricesJson) as Record<string, number>; } catch { return {}; } })(),
    fundamentals: (() => { try { const v = JSON.parse(r.fundamentalsJson) as FundamentalPoint[] | null; return Array.isArray(v) ? v : []; } catch { return []; } })(),
  }));
  if (stocks.length < 100)
    throw new Error(`Universo con precios insuficiente (${stocks.length}); carga lotes de precios primero`);
  const indexLabels = ["S&P 500", "Russell 3000", "Nasdaq 100", "EuroStoxx 50",
    "STOXX Europe 600", "Ibex 35", "Emergentes"];
  const coverageByIndex: Record<string, { total: number; withPrices: number; coveragePct: number }> = {};
  for (const label of indexLabels) {
    const members = rows.filter((row) => {
      try { return (JSON.parse(row.indicesJson) as string[]).includes(label); } catch { return false; }
    });
    const withPrices = members.filter((row) => row.priceStatus === "ok").length;
    coverageByIndex[label] = { total: members.length, withPrices,
      coveragePct: members.length ? round(withPrices / members.length * 100, 1) : 0 };
  }
  const totalCoveragePct = rows.length ? stocks.length / rows.length * 100 : 0;
  const minTotalCoveragePct = Number(process.env.FOREST_MIN_TOTAL_COVERAGE_PCT ?? 50);
  const minIndexCoveragePct = Number(process.env.FOREST_MIN_INDEX_COVERAGE_PCT ?? 20);
  const weakIndices = Object.entries(coverageByIndex)
    .filter(([, value]) => value.total > 0 && value.coveragePct < minIndexCoveragePct);
  if (totalCoveragePct < minTotalCoveragePct || weakIndices.length) {
    const detail = weakIndices.map(([name, value]) => `${name} ${value.coveragePct}% (${value.withPrices}/${value.total})`).join("; ");
    throw new Error(`Cobertura de precios insuficiente para entrenar sin sesgo de mercado. Total ${round(totalCoveragePct,1)}% (mínimo ${minTotalCoveragePct}%); cobertura mínima por índice ${minIndexCoveragePct}%. ${detail}`);
  }
  const [spyPrices, iefPrices] = await Promise.all([
    fetchMonthlyAsset("SPY"), fetchMonthlyAsset("IEF"),
  ]);
  const allMonths = [...new Set(stocks.flatMap((s) => Object.keys(s.prices)))].sort();
  const months = allMonths.filter((m) => m >= "2005-01");
  const spyRet = months.map((m, i) => {
    const a = spyPrices.get(months[i - 1] ?? ""), b = spyPrices.get(m);
    return a && b ? b / a - 1 : null;
  });
  const byMonth = buildSamples(stocks, months, spyRet, p.minYears * 12);
  const lastIdx = months.length - 1;
  const firstTestYear = Number(months[lastIdx]?.slice(0, 4)) - p.backtestYears + 1;
  const lastTestYear = Number(months[lastIdx]?.slice(0, 4));
  const totalYears = Math.max(0, lastTestYear - firstTestYear + 1);
  let completedYears = 0;
  const oos: { prob: number; y: number }[] = [];
  const curve: Record<string, unknown>[] = [];
  const stratRets: number[] = [], spyRets: number[] = [], balRets: number[] = [];
  let eq = 100, eqSpy = 100, eqBal = 100;
  let prevTop = new Set<string>();
  let turnoverSum = 0, turnoverN = 0;
  const boHistory: { year: number; hyper: Hyper; score: number }[] = [];
  let lastForest: Forest | null = null;
  let lastCalibrate: (p: number) => number = (v) => v;
  const retOf = (sample: Sample) => {
    const st = stocks[sample.stock];
    const cur = st?.prices[months[sample.monthIdx] ?? ""];
    const nxt = st?.prices[months[sample.monthIdx + 1] ?? ""];
    return cur && nxt ? nxt / cur - 1 : null;
  };
  for (let year = firstTestYear; year <= lastTestYear; year++) {
    if (execution.isCancelled?.()) throw new Error("FOREST_JOB_CANCELLED");
    await execution.onProgress?.({ phase: "training", year, completedYears, totalYears,
      message: "Preparando entrenamiento y validación del ejercicio " + year });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const testIdx = months.map((m, i) => Number(m.slice(0, 4)) === year ? i : -1)
      .filter((i) => i >= 0 && i < lastIdx);
    if (!testIdx.length) { completedYears++; continue; }
    const trainEnd = (testIdx[0] ?? 0) - 2; // purga de 1 mes
    const trainAll: Sample[] = [];
    for (let t = 0; t <= trainEnd; t++)
      for (const s of byMonth.get(t) ?? []) if (s.y >= 0) trainAll.push(s);
    if (trainAll.length < 5000) {
      completedYears++;
      await execution.onProgress?.({ phase: "skip", year, completedYears, totalYears,
        message: "Ejercicio " + year + " omitido: muestra de entrenamiento insuficiente" });
      continue;
    }
    const valStart = trainEnd - 23;
    const boTrain = subsample(trainAll.filter((s) => s.monthIdx < valStart), 30000, year);
    const boVal = subsample(trainAll.filter((s) => s.monthIdx >= valStart), 20000, year + 1);
    const bo = bayesianOptimize((hyper) => {
      const f = trainForest(boTrain, { ...hyper, trees: 40 }, year * 7 + hyper.depth);
      return logLoss(boVal.map((s) => predictForest(f, s.x)), boVal.map((s) => s.y));
    }, p.boTrials, year);
    boHistory.push(...bo.history.map((h) => ({ year, hyper: h.hyper, score: round(h.score, 4) })));
    const forest = trainForest(subsample(trainAll, 60000, year + 2),
      { ...bo.best, trees: 120 }, year + 3);
    lastForest = forest;
    const calibrate = platt(oos.map((o) => o.prob), oos.map((o) => o.y));
    lastCalibrate = calibrate;
    for (const t of testIdx) {
      if (execution.isCancelled?.()) throw new Error("FOREST_JOB_CANCELLED");
      if (t % 3 === 0) {
        await execution.onProgress?.({ phase: "backtest", year, completedYears, totalYears,
          message: "Evaluando meses fuera de muestra del ejercicio " + year });
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      const candidates = (byMonth.get(t) ?? []).filter((s) => s.y >= 0);
      if (candidates.length < p.topN * 3) continue;
      const scored = candidates.map((s) => ({
        s, prob: calibrate(predictForest(forest, s.x)),
      })).sort((a, b) => b.prob - a.prob);
      for (const { s, prob } of scored) oos.push({ prob, y: s.y });
      const top = scored.slice(0, p.topN);
      const topSymbols = new Set(top.map(({ s }) => stocks[s.stock]?.symbol ?? ""));
      const turnover = prevTop.size
        ? [...topSymbols].filter((x) => !prevTop.has(x)).length / p.topN : 1;
      turnoverSum += turnover; turnoverN++;
      prevTop = topSymbols;
      const strat = mean(top.map(({ s }) => retOf(s) ?? 0)) -
        turnover * (p.costBps / 10000);
      const spy = spyRet[t + 1] ?? 0;
      const iefA = iefPrices.get(months[t] ?? ""), iefB = iefPrices.get(months[t + 1] ?? "");
      const bal = 0.6 * spy + 0.4 * (iefA && iefB ? iefB / iefA - 1 : 0);
      stratRets.push(strat); spyRets.push(spy); balRets.push(bal);
      eq *= 1 + strat; eqSpy *= 1 + spy; eqBal *= 1 + bal;
      curve.push({ date: months[t + 1] ?? "", equity: round(eq, 2),
        spy: round(eqSpy, 2), balanced6040: round(eqBal, 2) });
    }
    completedYears++;
    await execution.onProgress?.({ phase: "year-complete", year, completedYears, totalYears,
      message: "Ejercicio " + year + " completado" });
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  if (!lastForest || !curve.length)
    throw new Error("Sin años de backtest válidos: falta historia o universo");
  // Ranking actual con el último modelo.
  const currentCandidates = byMonth.get(lastIdx) ?? [];
  const ranking = currentCandidates.map((s) => ({
    symbol: stocks[s.stock]?.symbol ?? "", name: stocks[s.stock]?.name ?? "",
    indices: stocks[s.stock]?.indices ?? [], sector: stocks[s.stock]?.sector ?? "",
    currency: stocks[s.stock]?.currency ?? null,
    probPct: round(lastCalibrate(predictForest(lastForest!, s.x)) * 100, 1),
  })).sort((a, b) => b.probPct - a.probPct).slice(0, 50);
  const probs = oos.map((o) => o.prob), ys = oos.map((o) => o.y);
  const pos = probs.filter((_, i) => ys[i] === 1), neg = probs.filter((_, i) => ys[i] === 0);
  let wins = 0;
  const negSorted = [...neg].sort((a, b) => a - b);
  for (const a of pos) {
    let lo = 0, hi = negSorted.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if ((negSorted[mid] ?? 0) < a) lo = mid + 1; else hi = mid; }
    wins += lo;
  }
  const baseRate = mean(ys);
  const calibration = Array.from({ length: 5 }, (_, b) => {
    const idx = probs.map((v, i) => v >= b / 5 && v < (b + 1) / 5 ? i : -1).filter((i) => i >= 0);
    return { bucket: `${b * 20}-${(b + 1) * 20} %`, n: idx.length,
      meanProbPct: idx.length ? round(mean(idx.map((i) => probs[i] ?? 0)) * 100, 1) : null,
      realizedPct: idx.length ? round(mean(idx.map((i) => ys[i] ?? 0)) * 100, 1) : null };
  });
  return {
    computedAt: new Date().toISOString(), params: p,
    universe: {
      total: rows.length, withPrices: stocks.length,
      eligibleCurrent: currentCandidates.length,
      withFundamentals: stocks.filter((s) => s.fundamentals.length).length,
      totalCoveragePct: round(totalCoveragePct, 1), coverageByIndex,
    },
    ranking,
    quality: {
      oosSamples: oos.length,
      accuracyPct: round(mean(probs.map((v, i) => (v >= 0.5 ? 1 : 0) === ys[i] ? 1 : 0)) * 100, 1),
      auc: pos.length && neg.length ? round(wins / (pos.length * neg.length), 3) : null,
      brier: round(mean(probs.map((v, i) => (v - (ys[i] ?? 0)) ** 2)), 3),
      brierBase: round(mean(ys.map((y) => (baseRate - y) ** 2)), 3),
      logLoss: round(logLoss(probs, ys), 3), calibration,
    },
    backtest: {
      curve,
      metrics: {
        strategy: monthlyMetrics(stratRets), spy: monthlyMetrics(spyRets),
        balanced6040: monthlyMetrics(balRets), costBps: p.costBps,
        avgTurnoverPct: turnoverN ? round(turnoverSum / turnoverN * 100, 1) : null,
      },
    },
    featureImportance: FEATURE_LABELS.map((label, j) => ({
      label, importancePct: round((lastForest?.importance[j] ?? 0) * 100, 1),
    })).sort((a, b) => b.importancePct - a.importancePct),
    boHistory,
    hyper: lastForest.hyper,
    limitations: [
      "Composición actual de los índices: sesgo de supervivencia en el backtest.",
      "Los ratios fundamentales proceden de fuentes point-in-time con trazabilidad por emisor (ESEF/OAM, SEC EDGAR u otros proveedores configurados); la cobertura no es universal y los emisores sin hechos utilizables permanecen ausentes.",
      "Retornos en divisa local de cotización, sin conversión a euros.",
      "Reconstrucción: el vídeo no especifica el universo exacto del fondo.",
    ],
  };
}
export type ForestResult = Awaited<ReturnType<typeof runForest>>;
