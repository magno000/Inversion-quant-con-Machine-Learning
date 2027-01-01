// Cliente HTTP propio para la API standalone.
// El servidor expone POST /api/actions/:action con cuerpo { args }.

export type RefreshStatus = {
  state: "idle" | "running" | "ok" | "partial" | "error";
  lastAttemptAt: string | null;
  lastUpdatedAt: string | null;
  error: string | null;
  items: Record<
    string,
    { ok: boolean; error: string | null; updatedAt: string | null }
  >;
};

export type Instrument = {
  id: number;
  symbol: string;
  label: string;
  grp: string;
  quote: {
    name: string;
    price: number | null;
    currency: string | null;
    changePercent: number | null;
    asOf: string | null;
    fetchedAt: string;
    history: { date: string; close: number }[];
  } | null;
};

export type Strategy = {
  id: number;
  name: string;
  rule: string;
  tickers: string[];
  lookbackWeeks: number;
  topN: number;
  rebalanceWeeks: number;
  costBps: number;
  cashSymbol: string;
  targetVolPct: number;
  hypothesis: string;
  status: string;
  updatedAt: string;
};

export type BacktestRun = {
  id: number;
  strategyId: number | null;
  name: string;
  params: Record<string, unknown>;
  metrics: Record<string, unknown>;
  curve: Record<string, unknown>[];
  weights: Record<string, unknown>[];
  createdAt: string;
};

export type Experiment = {
  id: number;
  title: string;
  hypothesis: string;
  mechanism: string;
  dataNeeded: string;
  validation: Record<string, boolean>;
  status: string;
  resultNotes: string;
  decision: string;
  sourceUrl: string;
  updatedAt: string;
};

export type Model = {
  id: number;
  name: string;
  family: string;
  target: string;
  features: string;
  validation: string;
  status: string;
  notes: string;
  updatedAt: string;
};

export type State = {
  instruments: Instrument[];
  status: RefreshStatus;
  strategies: Strategy[];
  runs: BacktestRun[];
  experiments: Experiment[];
  models: Model[];
  reading: { bookKey: string; status: string; notes: string }[];
  riskScenarios: {
    id: number;
    name: string;
    shocks: Record<string, number>;
    notes: string;
    createdAt: string;
  }[];
};

export type StrategyInput = {
  name: string;
  rule: "trend" | "momentum" | "mean_reversion" | "vol_target" | "risk_parity";
  tickers: string[];
  lookbackWeeks: number;
  topN: number;
  rebalanceWeeks: number;
  costBps: number;
  cashSymbol: string;
  targetVolPct: number;
  hypothesis: string;
  status: "idea" | "en_prueba" | "validada" | "descartada" | "en_seguimiento";
};

export type MacroReading = {
  id: string; label: string; block: string; sub: string; source: string;
  kind: "replica" | "proxy"; transform: string; lagDays: number;
  lastObservationDate: string | null; availableFrom: string | null;
  fetchedAt: string; value: number | null; z: number | null; error: string | null;
};
export type MacroMonth = {
  month: string; crecimiento: number | null; inflacion: number | null;
  politica: number | null; liquidez: number | null; riesgo: number | null;
  regime: string; regimeProb: number; probs: number[];
};
export type MacroSnapshot = {
  fetchedAt: string; okSources: number; totalSources: number;
  replicaCount: number; proxyCount: number; current: MacroMonth;
  allocation: Record<string, number>; history: MacroMonth[];
  readings: MacroReading[]; methodology: string;
};

export type SchemeMetrics = {
  months: number; cagrPct: number; volPct: number; maxDrawdownPct: number;
  sharpe: number; var95Pct?: number; worstMonthPct?: number;
};
export type GradientResult = {
  computedAt: string; assetsUsed: string[]; assetsFailed: string[];
  emfLabels: string[];
  current: {
    month: string; emf: number[];
    neighbors: { month: string; distance: number; spyNextPct: number | null }[];
    scores: { symbol: string; scorePct: number }[];
    selected: string[];
    weights: { symbol: string; equalPct: number; invVolPct: number; hrpPct: number; hrpLiquidityPct: number }[];
    liquidityWeightPct: number;
    exAnte: Record<string, { volPct: number; var95HistPct: number; var95ParamPct: number; worstMonthPct: number }>;
    hrpOrder: string[];
    hrpMerges: { a: string[]; b: string[]; distance: number }[];
    corr: { symbols: string[]; matrix: number[][] };
    cluster: number;
    clusters: { id: number; months: number; centroid: number[]; current: boolean }[];
    liquidity: { rawProbPct: number | null; probPct: number | null; investedPct: number;
      coefficients: { label: string; beta: number }[] };
  };
  liquidityHistory: { month: string; probPct: number; investedPct: number }[];
  liquidityQuality: { months: number; accuracyPct: number | null; auc: number | null;
    brier: number | null; brierBase: number | null; ceilingSharePct: number | null;
    calibration: { bucket: string; n: number; meanProbPct: number | null; realizedPct: number | null }[] };
  backtest: { curve: Record<string, unknown>[];
    metrics: Record<string, SchemeMetrics> & { avgTurnoverPct: number | null };
    worstMonthObjective: { limit18Met: boolean; limit20Met: boolean; worstMonthPct: number; note: string } };
  methodology: string;
};
export type UniverseStatus = {
  meta: { fetchedAt?: string; totalDeduped?: number;
    coverage?: Record<string, { count: number; error: string | null; source: string;
      provider?: string; cutoffDate?: string | null; publicationDate?: string | null; delayDays?: number | null; delayBasis?: "publication" | "cutoff" | "unknown"; cacheUsed?: boolean; cacheAgeDays?: number | null; cacheSavedAt?: string | null; fallbackError?: string | null }> } | null;
  total: number; withPrices: number; withFundamentals: number;
  fundamentalsBySymbol?: { symbol: string; source: string; publicationEstimated: boolean; estimatedAvailableFrom: string | null }[];
  byIndex: Record<string, { total: number; withPrices: number; withFundamentals: number }>;
  retrySummary?: { prices: { symbol: string; attempts: number; nextRetryAt: string; lastError: string }[]; fundamentals: { symbol: string; attempts: number; nextRetryAt: string; lastError: string }[] };
};
export type ForestResult = {
  computedAt: string;
  universe: { total: number; withPrices: number; eligibleCurrent: number; withFundamentals: number; totalCoveragePct?: number; coverageByIndex?: Record<string, { total: number; withPrices: number; coveragePct: number }> };
  ranking: { symbol: string; name: string; indices: string[]; sector: string;
    currency: string | null; probPct: number }[];
  quality: { oosSamples: number; accuracyPct: number; auc: number | null;
    brier: number; brierBase: number; logLoss: number;
    calibration: { bucket: string; n: number; meanProbPct: number | null; realizedPct: number | null }[] };
  backtest: { curve: Record<string, unknown>[];
    metrics: Record<string, SchemeMetrics> & { avgTurnoverPct: number | null } };
  featureImportance: { label: string; importancePct: number }[];
  boHistory: { year: number; score: number;
    hyper: { trees: number; depth: number; mtry: number; minLeaf: number; sampleFrac: number } }[];
  hyper: { trees: number; depth: number; mtry: number; minLeaf: number; sampleFrac: number };
  limitations: string[];
};

export type ActionResponses = {
  getState: State;
  refreshPanel: { status: RefreshStatus };
  populatePanel: { status: RefreshStatus };
  addInstrument: { symbol: string; lookupError: string | null };
  removeInstrument: { ok: boolean };
  saveStrategy: { id: number };
  deleteStrategy: { ok: boolean };
  runBacktest: {
    runId: number | null;
    metrics: Record<string, unknown>;
    curve: Record<string, unknown>[];
    weights: Record<string, unknown>[];
    warnings: string[];
  };
  deleteRun: { ok: boolean };
  saveExperiment: { id: number };
  deleteExperiment: { ok: boolean };
  saveModel: { id: number };
  deleteModel: { ok: boolean };
  setReading: { ok: boolean };
  saveRiskScenario: { id: number };
  deleteRiskScenario: { ok: boolean };
  generateHypothesis: {
    title: string;
    hypothesis: string;
    mechanism: string;
    dataNeeded: string;
    validationPlan: string;
    pitfalls: string;
  };
  critiqueExperiment: {
    strengths: string;
    leaks: string;
    overfitting: string;
    improvements: string;
    verdict: string;
  };
  getMacro: { snapshot: MacroSnapshot | null };
  refreshMacro: { snapshot: MacroSnapshot };
  runMacroBacktest: {
    runId: number | null;
    metrics: Record<string, unknown>;
    curve: Record<string, unknown>[];
  };
  getGradient: { result: GradientResult | null };
  computeGradient: { result: GradientResult; runId: number | null };
  getUniverseStatus: { status: UniverseStatus };
  refreshUniverse: { meta: unknown };
  loadStockPrices: { progress: Record<string, number> };
  loadStockFundamentals: { progress: Record<string, unknown> };
  getForest: { result: ForestResult | null };
  runForest: { result: ForestResult; runId: number | null };
  startForestJob: { jobId: string };
  getForestJob: { job: { jobId: string; status: "queued" | "running" | "cancelling" | "completed" | "failed" | "cancelled" | "interrupted"; progress?: { phase: string; year: number; completedYears: number; totalYears: number; message: string }; result?: ForestResult; error?: string; runId?: number | null } | null };
  cancelForestJob: { accepted: boolean };
  searchResearch: {
    results: {
      title: string;
      url: string | null;
      source: string | null;
      snippet: string | null;
    }[];
  };
};

export type ApiResponse<_Api, K extends keyof ActionResponses> =
  ActionResponses[K];

const TOKEN_KEY = "quant_admin_token";

async function call<K extends keyof ActionResponses>(
  action: K,
  args: unknown,
  retryAfterPrompt = true,
): Promise<ActionResponses[K]> {
  const token = window.localStorage.getItem(TOKEN_KEY);
  const res = await fetch(`/api/actions/${action}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { "x-admin-token": token } : {}),
    },
    body: JSON.stringify({ args }),
  });
  const payload = (await res.json().catch(() => null)) as
    | { ok: true; data: ActionResponses[K] }
    | { ok: false; error?: string }
    | null;
  if (res.status === 401 && retryAfterPrompt) {
    const entered = window.prompt(
      "Esta instalación protege las acciones de escritura. Introduce el ADMIN_TOKEN configurado en el servidor:",
    );
    if (entered) {
      window.localStorage.setItem(TOKEN_KEY, entered);
      return call(action, args, false);
    }
  }
  if (!res.ok || !payload?.ok) {
    throw new Error(
      payload && !payload.ok && payload.error
        ? payload.error
        : `Error ${res.status} al llamar a ${action}`,
    );
  }
  return payload.data;
}

export const api = {
  getState: (args: Record<string, never>) => call("getState", args),
  refreshPanel: (args: Record<string, never>) => call("refreshPanel", args),
  populatePanel: (args: Record<string, never>) => call("populatePanel", args),
  addInstrument: (args: { symbol: string; label: string; grp: string }) =>
    call("addInstrument", args),
  removeInstrument: (args: { id: number }) => call("removeInstrument", args),
  saveStrategy: (args: { id: number | null } & StrategyInput) =>
    call("saveStrategy", args),
  deleteStrategy: (args: { id: number }) => call("deleteStrategy", args),
  runBacktest: (
    args: { strategyId: number | null; save: boolean } & StrategyInput,
  ) => call("runBacktest", args),
  deleteRun: (args: { id: number }) => call("deleteRun", args),
  saveExperiment: (args: {
    id: number | null;
    title: string;
    hypothesis: string;
    mechanism: string;
    dataNeeded: string;
    validation: Record<string, boolean>;
    status: "idea" | "en_curso" | "en_validacion" | "concluido" | "descartado";
    resultNotes: string;
    decision: string;
    sourceUrl: string;
  }) => call("saveExperiment", args),
  deleteExperiment: (args: { id: number }) => call("deleteExperiment", args),
  saveModel: (args: {
    id: number | null;
    name: string;
    family: string;
    target: string;
    features: string;
    validation: string;
    status: "idea" | "prototipo" | "en_validacion" | "en_seguimiento" | "retirado";
    notes: string;
  }) => call("saveModel", args),
  deleteModel: (args: { id: number }) => call("deleteModel", args),
  setReading: (args: {
    bookKey: string;
    status: "pendiente" | "leyendo" | "leido" | "releyendo";
    notes: string;
  }) => call("setReading", args),
  saveRiskScenario: (args: {
    name: string;
    shocks: Record<string, number>;
    notes: string;
  }) => call("saveRiskScenario", args),
  deleteRiskScenario: (args: { id: number }) =>
    call("deleteRiskScenario", args),
  generateHypothesis: (args: { theme: string }) =>
    call("generateHypothesis", args),
  critiqueExperiment: (args: {
    title: string;
    hypothesis: string;
    mechanism: string;
    dataNeeded: string;
  }) => call("critiqueExperiment", args),
  searchResearch: (args: { query: string }) => call("searchResearch", args),
  getGradient: (args: Record<string, never>) => call("getGradient", args),
  computeGradient: (args: Record<string, number | boolean>) => call("computeGradient", args),
  getUniverseStatus: (args: Record<string, never>) => call("getUniverseStatus", args),
  refreshUniverse: (args: Record<string, never>) => call("refreshUniverse", args),
  loadStockPrices: (args: { batchSize: number }) => call("loadStockPrices", args),
  loadStockFundamentals: (args: { batchSize: number }) => call("loadStockFundamentals", args),
  getForest: (args: Record<string, never>) => call("getForest", args),
  runForest: (args: Record<string, number | boolean>) => call("runForest", args),
  startForestJob: (args: { minYears: number; topN: number; costBps: number; backtestYears: number; boTrials: number; save: boolean }) => call("startForestJob", args),
  getForestJob: (args: Record<string, never>) => call("getForestJob", args),
  cancelForestJob: (args: { jobId: string }) => call("cancelForestJob", args),
  getMacro: (args: Record<string, never>) => call("getMacro", args),
  refreshMacro: (args: Record<string, never>) => call("refreshMacro", args),
  runMacroBacktest: (args: { costBps: number; save: boolean }) =>
    call("runMacroBacktest", args),
};
