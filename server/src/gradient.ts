// Global Gradiente ML, fases 1-3: EMF mensual + KNN/clustering de meses
// similares, Hierarchical Risk Parity y gestión de liquidez por
// probabilidad de mercado. Reconstrucción transparente de la metodología
// descrita por José Suárez-Lledó (el vídeo no publica parámetros exactos).
import { fetchMonthlyAsset, monthlyMetrics, type buildMacroSnapshot } from "./macro.js";

export type GradientParams = {
  neighbors: number; clusters: number; assets: number; costBps: number;
  embargoMonths: number; hrpWindow: number; maxWeightPct: number;
  liquidityLowProb: number; liquidityLowInvested: number;
  liquidityHighProb: number; liquidityHighInvested: number;
};
export const GRADIENT_DEFAULTS: GradientParams = {
  neighbors: 20, clusters: 6, assets: 6, costBps: 10, embargoMonths: 12,
  hrpWindow: 36, maxWeightPct: 40,
  liquidityLowProb: 25, liquidityLowInvested: 70,
  liquidityHighProb: 50, liquidityHighInvested: 95,
};
export const GRADIENT_ASSETS = [
  "SPY", "QQQ", "IWM", "FEZ", "VGK", "EEM", "EWJ", "EWZ",
  "MTUM", "VLUE", "VUG", "QUAL", "USMV",
  "XLK", "XLE", "XLU", "XLF", "XLV", "XLI",
  "GLD", "SLV", "GDX", "TLT", "IEF", "HYG", "LQD", "BIL",
];
const EMF_LABELS = ["Crecimiento", "Inflación", "Política", "Liquidez", "Riesgo",
  "Momentum crecimiento 6m", "Momentum inflación 6m"];

type Snap = Awaited<ReturnType<typeof buildMacroSnapshot>>;
type Row = { month: string; emf: number[] };

const mean = (xs: number[]) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
const sd = (xs: number[]) => xs.length < 2 ? 0 :
  Math.sqrt(xs.reduce((a, b) => a + (b - mean(xs)) ** 2, 0) / (xs.length - 1));
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const round = (v: number, d = 4) => Math.round(v * 10 ** d) / 10 ** d;

export function emfRows(snapshot: Snap): Row[] {
  const h = snapshot.history;
  const rows: Row[] = [];
  h.forEach((r, i) => {
    const base = [r.crecimiento, r.inflacion, r.politica, r.liquidez, r.riesgo];
    const prev = h[i - 6];
    if (base.some((v) => v == null) || !prev || prev.crecimiento == null || prev.inflacion == null) return;
    rows.push({
      month: r.month,
      emf: [...base.map((v) => v ?? 0),
        (r.crecimiento ?? 0) - prev.crecimiento, (r.inflacion ?? 0) - prev.inflacion],
    });
  });
  return rows;
}

// ---------- Fase 1: KNN + k-means ----------
function neighborsAt(rows: Row[], t: number, p: GradientParams) {
  const cur = rows[t]; if (!cur) return [];
  const out: { idx: number; month: string; distance: number; weight: number }[] = [];
  for (let i = 0; i < t - p.embargoMonths; i++) {
    const r = rows[i]; if (!r) continue;
    const d = Math.sqrt(r.emf.reduce((a, v, k) => a + (v - (cur.emf[k] ?? 0)) ** 2, 0));
    out.push({ idx: i, month: r.month, distance: d, weight: Math.exp(-d) });
  }
  return out.sort((a, b) => a.distance - b.distance).slice(0, p.neighbors);
}
function kmeans(rows: Row[], k: number) {
  const n = rows.length;
  let centroids = Array.from({ length: k }, (_, j) =>
    [...(rows[Math.floor(((j + 0.5) / k) * n)]?.emf ?? [])]);
  let assign = new Array<number>(n).fill(0);
  for (let iter = 0; iter < 60; iter++) {
    assign = rows.map((r) => {
      let best = 0, bd = Infinity;
      centroids.forEach((c, j) => {
        const d = c.reduce((a, v, m) => a + (v - (r.emf[m] ?? 0)) ** 2, 0);
        if (d < bd) { bd = d; best = j; }
      });
      return best;
    });
    const next = centroids.map((c, j) => {
      const members = rows.filter((_, i) => assign[i] === j);
      return members.length
        ? c.map((_, m) => mean(members.map((r) => r.emf[m] ?? 0))) : c;
    });
    if (JSON.stringify(next) === JSON.stringify(centroids)) break;
    centroids = next;
  }
  return { centroids, assign };
}

// ---------- Fase 2: HRP ----------
function corrMatrix(rets: number[][]): number[][] {
  return rets.map((a, i) => rets.map((b, j) => {
    if (i === j) return 1;
    const ma = mean(a), mb = mean(b);
    const cov = a.reduce((s, v, t) => s + (v - ma) * ((b[t] ?? mb) - mb), 0);
    const den = Math.sqrt(a.reduce((s, v) => s + (v - ma) ** 2, 0) *
      b.reduce((s, v) => s + (v - mb) ** 2, 0));
    return den ? clamp(cov / den, -1, 1) : 0;
  }));
}
type Cluster = { members: number[]; left?: Cluster; right?: Cluster; dist: number };
function hrp(rets: number[][], maxWeight: number) {
  const n = rets.length;
  const corr = corrMatrix(rets);
  const dist = (i: number, j: number) => Math.sqrt(0.5 * (1 - (corr[i]?.[j] ?? 0)));
  let clusters: Cluster[] = rets.map((_, i) => ({ members: [i], dist: 0 }));
  const merges: { a: number[]; b: number[]; distance: number }[] = [];
  while (clusters.length > 1) {
    let bi = 0, bj = 1, bd = Infinity;
    for (let i = 0; i < clusters.length; i++)
      for (let j = i + 1; j < clusters.length; j++) {
        const d = Math.min(...(clusters[i]?.members ?? []).flatMap((a) =>
          (clusters[j]?.members ?? []).map((b) => dist(a, b))));
        if (d < bd) { bd = d; bi = i; bj = j; }
      }
    const A = clusters[bi]!, B = clusters[bj]!;
    merges.push({ a: A.members, b: B.members, distance: round(bd) });
    const merged: Cluster = { members: [...A.members, ...B.members], left: A, right: B, dist: bd };
    clusters = clusters.filter((_, i) => i !== bi && i !== bj);
    clusters.push(merged);
  }
  const order: number[] = [];
  const walk = (c: Cluster) => {
    if (!c.left || !c.right) { order.push(c.members[0] ?? 0); return; }
    walk(c.left); walk(c.right);
  };
  if (clusters[0]) walk(clusters[0]);
  const cov = rets.map((a, i) => rets.map((b, j) => {
    const ma = mean(a), mb = mean(b);
    return a.reduce((s, v, t) => s + (v - ma) * ((b[t] ?? mb) - mb), 0) /
      Math.max(a.length - 1, 1) * (i === j ? 1 : 1);
  }));
  const clusterVar = (members: number[]) => {
    const inv = members.map((i) => 1 / Math.max(cov[i]?.[i] ?? 1e-9, 1e-9));
    const tot = inv.reduce((a, b) => a + b, 0) || 1;
    const w = inv.map((v) => v / tot);
    let v = 0;
    members.forEach((i, a) => members.forEach((j, b) => {
      v += (w[a] ?? 0) * (w[b] ?? 0) * (cov[i]?.[j] ?? 0);
    }));
    return v;
  };
  const weights = new Array<number>(n).fill(1);
  const bisect = (members: number[]) => {
    if (members.length < 2) return;
    const half = Math.floor(members.length / 2);
    const left = members.slice(0, half), right = members.slice(half);
    const vl = clusterVar(left), vr = clusterVar(right);
    const alpha = 1 - vl / Math.max(vl + vr, 1e-12);
    left.forEach((i) => { weights[i] = (weights[i] ?? 1) * alpha; });
    right.forEach((i) => { weights[i] = (weights[i] ?? 1) * (1 - alpha); });
    bisect(left); bisect(right);
  };
  bisect(order);
  // Límite de peso iterativo con redistribución proporcional.
  let w = weights.map((v) => v / (weights.reduce((a, b) => a + b, 0) || 1));
  if (maxWeight < 1) {
    for (let iter = 0; iter < 50; iter++) {
      const over = w.map((v, i) => v > maxWeight ? i : -1).filter((i) => i >= 0);
      if (!over.length) break;
      let excess = 0;
      w = w.map((v) => { if (v > maxWeight) { excess += v - maxWeight; return maxWeight; } return v; });
      const under = w.map((v, i) => v < maxWeight ? i : -1).filter((i) => i >= 0);
      const base = under.reduce((a, i) => a + (w[i] ?? 0), 0) || 1;
      under.forEach((i) => { w[i] = (w[i] ?? 0) + excess * ((w[i] ?? 0) / base); });
    }
    const tot = w.reduce((a, b) => a + b, 0) || 1;
    w = w.map((v) => v / tot);
  }
  return { weights: w, order, merges, corr };
}
function schemeWeights(rets: number[][], p: GradientParams) {
  const n = rets.length;
  const equal = rets.map(() => 1 / n);
  const invRaw = rets.map((r) => 1 / Math.max(sd(r), 1e-6));
  const invTot = invRaw.reduce((a, b) => a + b, 0) || 1;
  const invVol = invRaw.map((v) => v / invTot);
  const h = hrp(rets, p.maxWeightPct / 100);
  return { equal, invVol, hrp: h.weights, order: h.order, merges: h.merges, corr: h.corr };
}
function exAnte(rets: number[][], w: number[]) {
  const months = rets[0]?.length ?? 0;
  const port = Array.from({ length: months }, (_, t) =>
    rets.reduce((a, r, i) => a + (w[i] ?? 0) * (r[t] ?? 0), 0));
  const vol = sd(port) * Math.sqrt(12) * 100;
  const sorted = [...port].sort((a, b) => a - b);
  const varHist = -(sorted[Math.floor(0.05 * sorted.length)] ?? 0) * 100;
  const varParam = -(mean(port) - 1.645 * sd(port)) * 100;
  return {
    volPct: round(vol, 2), var95HistPct: round(varHist, 2),
    var95ParamPct: round(varParam, 2),
    worstMonthPct: round((sorted[0] ?? 0) * 100, 2),
  };
}

// ---------- Fase 3: liquidez ----------
function logisticTrain(X: number[][], y: number[], lambda = 1) {
  const d = X[0]?.length ?? 0;
  const mu = Array.from({ length: d }, (_, j) => mean(X.map((r) => r[j] ?? 0)));
  const sg = Array.from({ length: d }, (_, j) => sd(X.map((r) => r[j] ?? 0)) || 1);
  const Z = X.map((r) => r.map((v, j) => ((v - (mu[j] ?? 0)) / (sg[j] ?? 1))));
  let beta = new Array<number>(d).fill(0), b0 = 0;
  for (let iter = 0; iter < 300; iter++) {
    const grad = new Array<number>(d).fill(0); let g0 = 0;
    Z.forEach((z, i) => {
      const lin = b0 + z.reduce((a, v, j) => a + v * (beta[j] ?? 0), 0);
      const p = 1 / (1 + Math.exp(-lin));
      const err = p - (y[i] ?? 0);
      g0 += err;
      z.forEach((v, j) => { grad[j] = (grad[j] ?? 0) + err * v; });
    });
    const lr = 0.5 / Math.max(Z.length, 1);
    b0 -= lr * g0;
    beta = beta.map((v, j) => v - lr * ((grad[j] ?? 0) + lambda * v));
  }
  return { beta, b0, mu, sg };
}
function logisticPredict(m: ReturnType<typeof logisticTrain>, x: number[]) {
  const lin = m.b0 + x.reduce((a, v, j) =>
    a + ((v - (m.mu[j] ?? 0)) / (m.sg[j] ?? 1)) * (m.beta[j] ?? 0), 0);
  return 1 / (1 + Math.exp(-lin));
}
function plattFit(probs: number[], y: number[]) {
  if (probs.length < 24) return { a: 1, b: 0 };
  const X = probs.map((p) => [Math.log(clamp(p, 1e-6, 1 - 1e-6) / (1 - clamp(p, 1e-6, 1 - 1e-6)))]);
  const m = logisticTrain(X, y, 0.1);
  return { a: (m.beta[0] ?? 1) / (m.sg[0] ?? 1), b: m.b0 - ((m.beta[0] ?? 0) * (m.mu[0] ?? 0)) / (m.sg[0] ?? 1) };
}
const plattApply = (pl: { a: number; b: number }, p: number) =>
  1 / (1 + Math.exp(-(pl.a * Math.log(clamp(p, 1e-6, 1 - 1e-6) /
    (1 - clamp(p, 1e-6, 1 - 1e-6))) + pl.b)));
function exposureFor(probPct: number, p: GradientParams) {
  if (probPct <= p.liquidityLowProb) return p.liquidityLowInvested;
  if (probPct >= p.liquidityHighProb) return p.liquidityHighInvested;
  const t = (probPct - p.liquidityLowProb) /
    Math.max(p.liquidityHighProb - p.liquidityLowProb, 1e-9);
  return p.liquidityLowInvested + t * (p.liquidityHighInvested - p.liquidityLowInvested);
}
function auc(probs: number[], y: number[]) {
  const pos = probs.filter((_, i) => y[i] === 1), neg = probs.filter((_, i) => y[i] === 0);
  if (!pos.length || !neg.length) return null;
  let wins = 0;
  for (const a of pos) for (const b of neg) wins += a > b ? 1 : a === b ? 0.5 : 0;
  return wins / (pos.length * neg.length);
}

// ---------- Cálculo completo fases 1-3 ----------
export async function computeGradient(snapshot: Snap, p: GradientParams) {
  const rows = emfRows(snapshot);
  if (rows.length < 96) throw new Error("Historia EMF insuficiente");
  const prices = new Map<string, Map<string, number>>();
  const failed: string[] = [];
  await Promise.all(GRADIENT_ASSETS.map(async (s) => {
    try { prices.set(s, await fetchMonthlyAsset(s)); }
    catch { failed.push(s); }
  }));
  const assets = GRADIENT_ASSETS.filter((s) => (prices.get(s)?.size ?? 0) > 60);
  if (!assets.includes("SPY") || !assets.includes("BIL") || assets.length < 10)
    throw new Error(`Precios mensuales insuficientes (${assets.length} activos)`);
  const monthIdx = new Map(rows.map((r, i) => [r.month, i]));
  const ret = (s: string, month: string, prevMonth: string) => {
    const a = prices.get(s)?.get(prevMonth), b = prices.get(s)?.get(month);
    return a && b ? b / a - 1 : null;
  };
  // Retorno del mes siguiente a la fila i (decisión al cierre de i).
  const nextRet = (s: string, i: number) => {
    const cur = rows[i]?.month, nxt = rows[i + 1]?.month;
    return cur && nxt ? ret(s, nxt, cur) : null;
  };
  const windowRets = (symbols: string[], t: number, window: number) =>
    symbols.map((s) => {
      const out: number[] = [];
      for (let i = t - window + 1; i <= t; i++) {
        const cur = rows[i]?.month, prev = rows[i - 1]?.month;
        const r = cur && prev ? ret(s, cur, prev) : null;
        out.push(r ?? 0);
      }
      return out;
    });
  const selectAt = (t: number) => {
    const neigh = neighborsAt(rows, t, p);
    const scores = assets.map((s) => {
      let num = 0, den = 0;
      for (const nb of neigh) {
        const r = nextRet(s, nb.idx);
        if (r != null) { num += nb.weight * r; den += nb.weight; }
      }
      return { symbol: s, score: den ? num / den : -Infinity };
    }).sort((a, b) => b.score - a.score);
    return { neigh, scores, selected: scores.slice(0, p.assets).map((x) => x.symbol) };
  };
  // Features liquidez: 7 EMF + retorno SPY 3m/6m, vol 6m, distancia MA12.
  const spyFeat = (t: number) => {
    const rets: number[] = [];
    for (let i = t - 11; i <= t; i++) {
      const cur = rows[i]?.month, prev = rows[i - 1]?.month;
      rets.push(cur && prev ? (ret("SPY", cur, prev) ?? 0) : 0);
    }
    const closes = Array.from({ length: 12 }, (_, k) =>
      prices.get("SPY")?.get(rows[t - 11 + k]?.month ?? "") ?? 0).filter((v) => v > 0);
    const last = closes[closes.length - 1] ?? 0;
    return [
      rets.slice(-3).reduce((a, r) => a * (1 + r), 1) - 1,
      rets.slice(-6).reduce((a, r) => a * (1 + r), 1) - 1,
      sd(rets.slice(-6)) * Math.sqrt(12),
      closes.length && mean(closes) ? last / mean(closes) - 1 : 0,
    ];
  };
  const liqX = rows.map((r, t) => [...r.emf, ...spyFeat(t)]);
  const liqY = rows.map((_, t) => {
    const r = nextRet("SPY", t);
    return r == null ? null : r > 0 ? 1 : 0;
  });
  // Probabilidades walk-forward: reajuste anual, Platt secuencial OOS.
  const rawProb = new Array<number | null>(rows.length).fill(null);
  const calProb = new Array<number | null>(rows.length).fill(null);
  let model: ReturnType<typeof logisticTrain> | null = null;
  let modelYear = -1;
  const oosP: number[] = [], oosY: number[] = [];
  for (let t = 60; t < rows.length; t++) {
    const year = Number(rows[t]?.month.slice(0, 4));
    if (!model || year !== modelYear) {
      const X: number[][] = [], y: number[] = [];
      for (let i = 24; i < t; i++) {
        if (liqY[i] != null) { X.push(liqX[i] ?? []); y.push(liqY[i] ?? 0); }
      }
      if (X.length >= 48) model = logisticTrain(X, y);
      modelYear = year;
    }
    if (!model) continue;
    const raw = logisticPredict(model, liqX[t] ?? []);
    rawProb[t] = raw;
    calProb[t] = plattApply(plattFit(oosP, oosY), raw);
    if (liqY[t] != null && t < rows.length - 1) { oosP.push(raw); oosY.push(liqY[t] ?? 0); }
  }
  // Backtest mensual walk-forward de los esquemas.
  const schemes = ["equal", "invVol", "hrp", "hrpLiquidity", "spy", "balanced6040"] as const;
  const retsBy: Record<string, number[]> = Object.fromEntries(schemes.map((s) => [s, []]));
  const curve: Record<string, unknown>[] = [];
  const equity: Record<string, number> = Object.fromEntries(schemes.map((s) => [s, 100]));
  let prevW: Record<string, Record<string, number>> = {};
  let turnoverSum = 0, turnoverN = 0;
  const exposureHist: { month: string; probPct: number; investedPct: number }[] = [];
  const startT = Math.max(72, p.hrpWindow + 24);
  for (let t = startT; t < rows.length - 1; t++) {
    const { selected } = selectAt(t);
    if (selected.length < 3) continue;
    const wr = windowRets(selected, t, p.hrpWindow);
    const sw = schemeWeights(wr, p);
    const prob = calProb[t];
    const invested = prob == null ? 100 : exposureFor(prob * 100, p);
    if (prob != null) exposureHist.push({
      month: rows[t]?.month ?? "", probPct: round(prob * 100, 1),
      investedPct: round(invested, 1),
    });
    const weightMaps: Record<string, Record<string, number>> = {
      equal: Object.fromEntries(selected.map((s, i) => [s, sw.equal[i] ?? 0])),
      invVol: Object.fromEntries(selected.map((s, i) => [s, sw.invVol[i] ?? 0])),
      hrp: Object.fromEntries(selected.map((s, i) => [s, sw.hrp[i] ?? 0])),
      hrpLiquidity: Object.fromEntries([
        ...selected.map((s, i) => [s, (sw.hrp[i] ?? 0) * invested / 100] as [string, number]),
        ["BIL", 1 - invested / 100] as [string, number],
      ]),
    };
    const monthRets: Record<string, number> = {};
    for (const scheme of ["equal", "invVol", "hrp", "hrpLiquidity"] as const) {
      const wm = weightMaps[scheme] ?? {};
      let r = 0;
      for (const [s, w] of Object.entries(wm)) r += w * (nextRet(s, t) ?? 0);
      const prev = prevW[scheme] ?? {};
      const symbols = new Set([...Object.keys(wm), ...Object.keys(prev)]);
      const turnover = [...symbols].reduce((a, s) =>
        a + Math.abs((wm[s] ?? 0) - (prev[s] ?? 0)), 0) / 2;
      if (scheme === "hrpLiquidity") { turnoverSum += turnover; turnoverN++; }
      r -= turnover * (p.costBps / 10000);
      monthRets[scheme] = r;
    }
    prevW = weightMaps;
    monthRets.spy = nextRet("SPY", t) ?? 0;
    monthRets.balanced6040 = 0.6 * monthRets.spy + 0.4 * (nextRet("IEF", t) ?? 0);
    for (const s of schemes) {
      retsBy[s]?.push(monthRets[s] ?? 0);
      equity[s] = (equity[s] ?? 100) * (1 + (monthRets[s] ?? 0));
    }
    curve.push({
      date: rows[t + 1]?.month ?? "",
      equal: round(equity.equal ?? 100, 2), invVol: round(equity.invVol ?? 100, 2),
      hrp: round(equity.hrp ?? 100, 2), hrpLiquidity: round(equity.hrpLiquidity ?? 100, 2),
      spy: round(equity.spy ?? 100, 2), balanced6040: round(equity.balanced6040 ?? 100, 2),
    });
  }
  const schemeMetrics = Object.fromEntries(schemes.map((s) => {
    const r = retsBy[s] ?? [];
    const sorted = [...r].sort((a, b) => a - b);
    return [s, {
      ...monthlyMetrics(r),
      var95Pct: round(-(sorted[Math.floor(0.05 * sorted.length)] ?? 0) * 100, 2),
      worstMonthPct: round((sorted[0] ?? 0) * 100, 2),
    }];
  }));
  // Estado actual.
  const t = rows.length - 1;
  const cur = selectAt(t);
  const wr = windowRets(cur.selected, t, p.hrpWindow);
  const sw = schemeWeights(wr, p);
  const { centroids, assign } = kmeans(rows, p.clusters);
  const currentCluster = assign[t] ?? 0;
  const probNow = calProb[t] ?? rawProb[t];
  const investedNow = probNow == null ? 100 : exposureFor(probNow * 100, p);
  const oosCal = oosP.map((raw, i) => plattApply(plattFit(oosP.slice(0, i), oosY.slice(0, i)), raw));
  const baseRate = mean(oosY);
  const calibration = Array.from({ length: 5 }, (_, b) => {
    const idx = oosCal.map((v, i) => v >= b / 5 && v < (b + 1) / 5 ? i : -1).filter((i) => i >= 0);
    return {
      bucket: `${b * 20}-${(b + 1) * 20} %`, n: idx.length,
      meanProbPct: idx.length ? round(mean(idx.map((i) => oosCal[i] ?? 0)) * 100, 1) : null,
      realizedPct: idx.length ? round(mean(idx.map((i) => oosY[i] ?? 0)) * 100, 1) : null,
    };
  });
  const worstLiq = (schemeMetrics.hrpLiquidity as { worstMonthPct: number }).worstMonthPct;
  return {
    computedAt: new Date().toISOString(),
    params: p,
    assetsUsed: assets, assetsFailed: failed,
    emfLabels: EMF_LABELS,
    current: {
      month: rows[t]?.month ?? "",
      emf: (rows[t]?.emf ?? []).map((v) => round(v, 3)),
      neighbors: cur.neigh.map((nb) => ({
        month: nb.month, distance: round(nb.distance, 3),
        emf: (rows[nb.idx]?.emf ?? []).map((v) => round(v, 2)),
        spyNextPct: (() => { const r = nextRet("SPY", nb.idx); return r == null ? null : round(r * 100, 2); })(),
      })),
      scores: cur.scores.map((s) => ({ symbol: s.symbol, scorePct: round(s.score * 100, 3) })),
      selected: cur.selected,
      weights: cur.selected.map((s, i) => ({
        symbol: s,
        equalPct: round((sw.equal[i] ?? 0) * 100, 2),
        invVolPct: round((sw.invVol[i] ?? 0) * 100, 2),
        hrpPct: round((sw.hrp[i] ?? 0) * 100, 2),
        hrpLiquidityPct: round((sw.hrp[i] ?? 0) * investedNow, 2),
      })),
      liquidityWeightPct: round(100 - investedNow, 2),
      exAnte: {
        equal: exAnte(wr, sw.equal), invVol: exAnte(wr, sw.invVol), hrp: exAnte(wr, sw.hrp),
      },
      hrpOrder: sw.order.map((i) => cur.selected[i] ?? ""),
      hrpMerges: sw.merges.map((m) => ({
        a: m.a.map((i) => cur.selected[i] ?? ""), b: m.b.map((i) => cur.selected[i] ?? ""),
        distance: m.distance,
      })),
      corr: {
        symbols: sw.order.map((i) => cur.selected[i] ?? ""),
        matrix: sw.order.map((i) => sw.order.map((j) => round(sw.corr[i]?.[j] ?? 0, 2))),
      },
      cluster: currentCluster,
      clusters: centroids.map((c, j) => ({
        id: j, months: assign.filter((a) => a === j).length,
        centroid: c.map((v) => round(v, 2)), current: j === currentCluster,
      })),
      liquidity: {
        rawProbPct: rawProb[t] == null ? null : round((rawProb[t] ?? 0) * 100, 1),
        probPct: probNow == null ? null : round(probNow * 100, 1),
        investedPct: round(investedNow, 1),
        coefficients: model ? [...EMF_LABELS, "SPY ret 3m", "SPY ret 6m", "SPY vol 6m", "SPY vs MA12"]
          .map((label, j) => ({ label, beta: round(model?.beta[j] ?? 0, 3) })) : [],
      },
    },
    liquidityHistory: exposureHist,
    liquidityQuality: {
      months: oosY.length,
      accuracyPct: oosY.length ? round(mean(oosCal.map((v, i) =>
        (v >= 0.5 ? 1 : 0) === oosY[i] ? 1 : 0)) * 100, 1) : null,
      auc: (() => { const a = auc(oosCal, oosY); return a == null ? null : round(a, 3); })(),
      brier: oosY.length ? round(mean(oosCal.map((v, i) => (v - (oosY[i] ?? 0)) ** 2)), 3) : null,
      brierBase: oosY.length ? round(mean(oosY.map((y) => (baseRate - y) ** 2)), 3) : null,
      calibration,
      ceilingSharePct: exposureHist.length
        ? round(exposureHist.filter((e) => e.investedPct >= p.liquidityHighInvested - 0.01).length /
          exposureHist.length * 100, 1) : null,
    },
    backtest: {
      curve, metrics: schemeMetrics,
      avgTurnoverPct: turnoverN ? round(turnoverSum / turnoverN * 100, 1) : null,
      worstMonthObjective: {
        limit18Met: worstLiq >= -18, limit20Met: worstLiq >= -20,
        worstMonthPct: worstLiq,
        note: "Objetivo de caída máxima mensual ≤18-20 % evaluado cierre a cierre en el backtest; no es una garantía.",
      },
    },
    methodology: "Fase 1: EMF de 7 factores (5 compuestos Macro Monitor + momentum 6m de " +
      "crecimiento e inflación), vecinos KNN con embargo, k-means y selección por desempeño " +
      "posterior ponderado por cercanía. Fase 2: HRP clásico (correlación, clustering " +
      "jerárquico single-linkage, cuasi-diagonalización, bisección recursiva). Fase 3: " +
      "logística L2 de P(SPY>0) walk-forward con recalibración Platt y curva de exposición " +
      "configurable, resto en BIL. Reconstrucción transparente: el vídeo no publica los " +
      "parámetros exactos del fondo.",
    _monthIdxSize: monthIdx.size,
  };
}
export type GradientResult = Awaited<ReturnType<typeof computeGradient>>;
