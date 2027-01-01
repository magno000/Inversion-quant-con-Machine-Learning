import {
  defineAction,
  refreshEach,
  refreshStatus,
  refreshStatusSchema,
  z,
  type ActionsModule,
  type Ctx,
} from "./runtime.js";
import { asc, desc, eq } from "drizzle-orm";
import * as schema from "./schema.js";
import { buildMacroSnapshot, loadMacro, macroBacktest, saveMacro } from "./macro.js";
import { computeGradient, GRADIENT_DEFAULTS } from "./gradient.js";
import { getStore, loadFundamentalsBatch, loadPriceBatch, saveUniverse, setStore, universeStatus } from "./universe.js";
import { runForest } from "./forest.js";

const PANEL_REFRESH = "panel";

// Universo de referencia inicial: los instrumentos que la presentación
// Macro Monitor sigue (índices, factores, sectores, metales, duración,
// crédito, liquidez), con ETF cotizados como vehículo observable.
// Es editable desde la interfaz: se pueden añadir y quitar tickers.
const DEFAULT_UNIVERSE: { symbol: string; label: string; grp: string }[] = [
  { symbol: "SPY", label: "S&P 500", grp: "Índices" },
  { symbol: "QQQ", label: "Nasdaq 100", grp: "Índices" },
  { symbol: "FEZ", label: "EuroStoxx 50", grp: "Índices" },
  { symbol: "VGK", label: "Europa amplia", grp: "Índices" },
  { symbol: "EEM", label: "Emergentes", grp: "Índices" },
  { symbol: "EWJ", label: "Japón", grp: "Índices" },
  { symbol: "EWZ", label: "Brasil", grp: "Índices" },
  { symbol: "MTUM", label: "Factor momentum EE. UU.", grp: "Factores" },
  { symbol: "VLUE", label: "Factor value EE. UU.", grp: "Factores" },
  { symbol: "VUG", label: "Factor growth EE. UU.", grp: "Factores" },
  { symbol: "QUAL", label: "Factor quality EE. UU.", grp: "Factores" },
  { symbol: "USMV", label: "Factor mínima volatilidad", grp: "Factores" },
  { symbol: "XLK", label: "Sector tecnología", grp: "Sectores" },
  { symbol: "XLE", label: "Sector energía", grp: "Sectores" },
  { symbol: "XLU", label: "Sector utilities", grp: "Sectores" },
  { symbol: "XLF", label: "Sector financieras", grp: "Sectores" },
  { symbol: "XLV", label: "Sector salud", grp: "Sectores" },
  { symbol: "XLI", label: "Sector industriales", grp: "Sectores" },
  { symbol: "GLD", label: "Oro", grp: "Macro y defensivos" },
  { symbol: "SLV", label: "Plata", grp: "Macro y defensivos" },
  { symbol: "GDX", label: "Mineras de oro", grp: "Macro y defensivos" },
  { symbol: "TLT", label: "Tesoro EE. UU. 20+ años", grp: "Macro y defensivos" },
  { symbol: "IEF", label: "Tesoro EE. UU. 7-10 años", grp: "Macro y defensivos" },
  { symbol: "HYG", label: "Crédito high yield", grp: "Macro y defensivos" },
  { symbol: "LQD", label: "Crédito investment grade", grp: "Macro y defensivos" },
  { symbol: "BIL", label: "Letras 1-3 meses (liquidez)", grp: "Macro y defensivos" },
  { symbol: "UUP", label: "Dólar (índice, ETF)", grp: "Macro y defensivos" },
  { symbol: "USO", label: "Petróleo (ETF)", grp: "Macro y defensivos" },
  { symbol: "VIXY", label: "Volatilidad (futuros VIX, ETF)", grp: "Macro y defensivos" },
];

type Point = { date: string; close: number };
type QuoteData = {
  name: string;
  price: number | null;
  currency: string | null;
  changePercent: number | null;
  asOf: string | null;
  history: Point[];
};

function sinceYearsAgo(years: number): string {
  const d = new Date();
  d.setFullYear(d.getFullYear() - years);
  return d.toISOString().slice(0, 10);
}

type FinanceContent = {
  instrument: {
    name: string;
    price: number | null;
    currency: string | null;
    change_percent: number | null;
    as_of: string | null;
    history?: { points?: { date: string | null; close: number | null }[] } | null;
  } | null;
};

async function fetchQuote(ctx: Ctx, symbol: string): Promise<QuoteData> {
  const res = await ctx.tool.finance_ticker(symbol, {
    interval: "1w",
    since: sinceYearsAgo(6),
  });
  const inst = (res.content as unknown as FinanceContent).instrument;
  if (!inst) throw new Error(`Sin datos para ${symbol}`);
  const history = (inst.history?.points ?? [])
    .filter((p): p is { date: string; close: number } => !!p.date && p.close != null)
    .map((p) => ({ date: p.date.slice(0, 10), close: p.close }));
  if (history.length < 30) throw new Error(`Histórico insuficiente para ${symbol}`);
  return {
    name: inst.name,
    price: inst.price ?? history[history.length - 1]?.close ?? null,
    currency: inst.currency ?? null,
    changePercent: inst.change_percent ?? null,
    asOf: inst.as_of ?? null,
    history,
  };
}

async function saveQuote(ctx: Ctx, symbol: string, q: QuoteData) {
  const db = ctx.db();
  const values = {
    symbol,
    name: q.name,
    price: q.price,
    currency: q.currency,
    changePercent: q.changePercent,
    asOf: q.asOf,
    historyJson: JSON.stringify(q.history),
    fetchedAt: new Date(),
  };
  const existing = await db.select().from(schema.quotes).where(eq(schema.quotes.symbol, symbol));
  if (existing.length) {
    await db.update(schema.quotes).set(values).where(eq(schema.quotes.symbol, symbol));
  } else {
    await db.insert(schema.quotes).values(values);
  }
}

async function ensureUniverse(ctx: Ctx) {
  const db = ctx.db();
  const rows = await db.select().from(schema.instruments);
  if (rows.length) return rows;
  await db.insert(schema.instruments).values(
    DEFAULT_UNIVERSE.map((d, i) => ({ ...d, sort: i })),
  );
  return db.select().from(schema.instruments).orderBy(asc(schema.instruments.sort));
}

function refreshPanelData(ctx: Ctx, only?: { id: number; symbol: string }[]) {
  return (async () => {
    const instruments = only ?? (await ensureUniverse(ctx));
    return refreshEach(ctx, PANEL_REFRESH, {
      items: instruments,
      onlyItems: !!only,
      itemKey: (i) => i.symbol,
      label: "instrumentos",
      fetch: (i) => fetchQuote(ctx, i.symbol),
      save: (i, q) => saveQuote(ctx, i.symbol, q),
    });
  })();
}

const instrumentOut = z.object({
  id: z.number(),
  symbol: z.string(),
  label: z.string(),
  grp: z.string(),
  quote: z
    .object({
      name: z.string(),
      price: z.number().nullable(),
      currency: z.string().nullable(),
      changePercent: z.number().nullable(),
      asOf: z.string().nullable(),
      fetchedAt: z.string(),
      history: z.array(z.object({ date: z.string(), close: z.number() })),
    })
    .nullable(),
});

const strategyShape = {
  name: z.string().trim().min(1, "Pon un nombre a la estrategia").max(120),
  rule: z.enum(["trend", "momentum", "mean_reversion", "vol_target", "risk_parity"]),
  tickers: z.array(z.string().trim().min(1).max(12)).min(1).max(16),
  lookbackWeeks: z.number().int().min(4).max(104),
  topN: z.number().int().min(1).max(16),
  rebalanceWeeks: z.number().int().min(1).max(26),
  costBps: z.number().min(0).max(200),
  cashSymbol: z.string().trim().min(1).max(12),
  targetVolPct: z.number().min(2).max(40),
  hypothesis: z.string().max(2000),
  status: z.enum(["idea", "en_prueba", "validada", "descartada", "en_seguimiento"]),
};

function parseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const forestJobControllers = new Map<string, AbortController>();

export const Actions = {
  getState: defineAction({
    description:
      "Devuelve el panel (instrumentos con cotización e histórico semanal), estrategias, backtests guardados, experimentos, modelos, lectura y escenarios de riesgo.",
    request: z.object({}),
    response: z.object({
      instruments: z.array(instrumentOut),
      status: refreshStatusSchema,
      strategies: z.array(
        z.object({
          id: z.number(), name: z.string(), rule: z.string(),
          tickers: z.array(z.string()), lookbackWeeks: z.number(), topN: z.number(),
          rebalanceWeeks: z.number(), costBps: z.number(), cashSymbol: z.string(),
          targetVolPct: z.number(), hypothesis: z.string(), status: z.string(),
          updatedAt: z.string(),
        }),
      ),
      runs: z.array(
        z.object({
          id: z.number(), strategyId: z.number().nullable(), name: z.string(),
          params: z.record(z.string(), z.unknown()),
          metrics: z.record(z.string(), z.unknown()),
          curve: z.array(z.record(z.string(), z.unknown())),
          weights: z.array(z.record(z.string(), z.unknown())),
          createdAt: z.string(),
        }),
      ),
      experiments: z.array(
        z.object({
          id: z.number(), title: z.string(), hypothesis: z.string(), mechanism: z.string(),
          dataNeeded: z.string(), validation: z.record(z.string(), z.boolean()),
          status: z.string(), resultNotes: z.string(), decision: z.string(),
          sourceUrl: z.string(), updatedAt: z.string(),
        }),
      ),
      models: z.array(
        z.object({
          id: z.number(), name: z.string(), family: z.string(), target: z.string(),
          features: z.string(), validation: z.string(), status: z.string(),
          notes: z.string(), updatedAt: z.string(),
        }),
      ),
      reading: z.array(
        z.object({ bookKey: z.string(), status: z.string(), notes: z.string() }),
      ),
      riskScenarios: z.array(
        z.object({
          id: z.number(), name: z.string(),
          shocks: z.record(z.string(), z.number()), notes: z.string(),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx) {
      const db = ctx.db();
      const instruments = await ensureUniverse(ctx);
      const quotes = await db.select().from(schema.quotes);
      const bySymbol = new Map(quotes.map((q) => [q.symbol, q]));
      const [strategies, runs, experiments, models, reading, riskScenarios] = await Promise.all([
        db.select().from(schema.strategies).orderBy(desc(schema.strategies.updatedAt)),
        db.select().from(schema.backtestRuns).orderBy(desc(schema.backtestRuns.id)).limit(30),
        db.select().from(schema.experiments).orderBy(desc(schema.experiments.updatedAt)),
        db.select().from(schema.models).orderBy(desc(schema.models.updatedAt)),
        db.select().from(schema.reading),
        db.select().from(schema.riskScenarios).orderBy(desc(schema.riskScenarios.id)),
      ]);
      return {
        instruments: instruments
          .slice()
          .sort((a, b) => a.sort - b.sort)
          .map((i) => {
            const q = bySymbol.get(i.symbol);
            return {
              id: i.id, symbol: i.symbol, label: i.label, grp: i.grp,
              quote: q
                ? {
                    name: q.name, price: q.price, currency: q.currency,
                    changePercent: q.changePercent, asOf: q.asOf,
                    fetchedAt: q.fetchedAt.toISOString(),
                    history: parseJson<Point[]>(q.historyJson, []),
                  }
                : null,
            };
          }),
        status: await refreshStatus(ctx, PANEL_REFRESH),
        strategies: strategies.map((s) => ({
          id: s.id, name: s.name, rule: s.rule,
          tickers: parseJson<string[]>(s.tickersJson, []),
          lookbackWeeks: s.lookbackWeeks, topN: s.topN,
          rebalanceWeeks: s.rebalanceWeeks, costBps: s.costBps,
          cashSymbol: s.cashSymbol, targetVolPct: s.targetVolPct,
          hypothesis: s.hypothesis, status: s.status,
          updatedAt: s.updatedAt.toISOString(),
        })),
        runs: runs.map((r) => ({
          id: r.id, strategyId: r.strategyId, name: r.name,
          params: parseJson(r.paramsJson, {}),
          metrics: parseJson(r.metricsJson, {}),
          curve: parseJson(r.curveJson, []),
          weights: parseJson(r.weightsJson, []),
          createdAt: r.createdAt.toISOString(),
        })),
        experiments: experiments.map((e) => ({
          id: e.id, title: e.title, hypothesis: e.hypothesis, mechanism: e.mechanism,
          dataNeeded: e.dataNeeded,
          validation: parseJson<Record<string, boolean>>(e.validationJson, {}),
          status: e.status, resultNotes: e.resultNotes, decision: e.decision,
          sourceUrl: e.sourceUrl, updatedAt: e.updatedAt.toISOString(),
        })),
        models: models.map((m) => ({
          id: m.id, name: m.name, family: m.family, target: m.target,
          features: m.features, validation: m.validation, status: m.status,
          notes: m.notes, updatedAt: m.updatedAt.toISOString(),
        })),
        reading: reading.map((r) => ({ bookKey: r.bookKey, status: r.status, notes: r.notes })),
        riskScenarios: riskScenarios.map((r) => ({
          id: r.id, name: r.name,
          shocks: parseJson<Record<string, number>>(r.shocksJson, {}),
          notes: r.notes, createdAt: r.createdAt.toISOString(),
        })),
      };
    },
  }),

  refreshPanel: defineAction({
    description:
      "Actualiza cotizaciones e históricos semanales de todos los instrumentos del panel; un fallo conserva la última lectura y queda registrado.",
    request: z.object({}),
    response: z.object({ status: refreshStatusSchema }),
    async handler(ctx) {
      const status = await refreshPanelData(ctx);
      ctx.invalidateQueries();
      return { status };
    },
  }),

  populatePanel: defineAction({
    description:
      "Primera carga: crea el universo de referencia y descarga sus cotizaciones e históricos.",
    request: z.object({}),
    response: z.object({ status: refreshStatusSchema }),
    async handler(ctx) {
      const status = await refreshPanelData(ctx);
      ctx.invalidateQueries();
      return { status };
    },
  }),

  addInstrument: defineAction({
    description: "Añade un ticker al panel y descarga su cotización e histórico semanal.",
    request: z.object({
      symbol: z.string().trim().min(1, "Escribe un ticker").max(12),
      label: z.string().trim().max(80),
      grp: z.string().trim().min(1).max(40),
    }),
    response: z.object({ symbol: z.string(), lookupError: z.string().nullable() }),
    async handler(ctx, args) {
      const db = ctx.db();
      const symbol = args.symbol.toUpperCase();
      const existing = await db.select().from(schema.instruments)
        .where(eq(schema.instruments.symbol, symbol));
      let id = existing[0]?.id;
      if (!id) {
        const all = await db.select().from(schema.instruments);
        const [row] = await db.insert(schema.instruments)
          .values({ symbol, label: args.label || symbol, grp: args.grp, sort: all.length })
          .returning();
        id = row?.id ?? 0;
      }
      const status = await refreshPanelData(ctx, [{ id, symbol }])
        .catch(() => refreshStatus(ctx, PANEL_REFRESH));
      ctx.invalidateQueries();
      return { symbol, lookupError: status.items[symbol]?.error ?? null };
    },
  }),

  removeInstrument: defineAction({
    description: "Quita un instrumento del panel de seguimiento.",
    request: z.object({ id: z.number().int() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db();
      await db.delete(schema.instruments).where(eq(schema.instruments.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  saveStrategy: defineAction({
    description: "Crea o actualiza una estrategia del laboratorio con su regla, universo y parámetros.",
    request: z.object({ id: z.number().int().nullable(), ...strategyShape }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db();
      const values = {
        name: args.name, rule: args.rule,
        tickersJson: JSON.stringify(args.tickers.map((t) => t.toUpperCase())),
        lookbackWeeks: args.lookbackWeeks, topN: args.topN,
        rebalanceWeeks: args.rebalanceWeeks, costBps: args.costBps,
        cashSymbol: args.cashSymbol.toUpperCase(), targetVolPct: args.targetVolPct,
        hypothesis: args.hypothesis, status: args.status, updatedAt: new Date(),
      };
      let id = args.id;
      if (id) {
        await db.update(schema.strategies).set(values).where(eq(schema.strategies.id, id));
      } else {
        const [row] = await db.insert(schema.strategies).values(values).returning();
        id = row?.id ?? 0;
      }
      ctx.invalidateQueries();
      return { id };
    },
  }),

  deleteStrategy: defineAction({
    description: "Elimina una estrategia guardada del laboratorio.",
    request: z.object({ id: z.number().int() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db();
      await db.delete(schema.strategies).where(eq(schema.strategies.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  runBacktest: defineAction({
    description:
      "Ejecuta un backtest semanal con costes, división temporal fuera de muestra y métricas de riesgo; opcionalmente guarda la ejecución.",
    request: z.object({
      strategyId: z.number().int().nullable(),
      save: z.boolean(),
      ...strategyShape,
    }),
    response: z.object({
      runId: z.number().nullable(),
      metrics: z.record(z.string(), z.unknown()),
      curve: z.array(z.record(z.string(), z.unknown())),
      weights: z.array(z.record(z.string(), z.unknown())),
      warnings: z.array(z.string()),
    }),
    async handler(ctx, args) {
      const tickers = [...new Set(args.tickers.map((t) => t.toUpperCase()))];
      const cash = args.cashSymbol.toUpperCase();
      const needed = [...new Set([...tickers, cash, "SPY"])];
      const db = ctx.db();
      const cached = await db.select().from(schema.quotes);
      const cacheMap = new Map(cached.map((q) => [q.symbol, q]));
      const series = new Map<string, Point[]>();
      const warnings: string[] = [];
      await Promise.all(
        needed.map(async (sym) => {
          const c = cacheMap.get(sym);
          const fresh = c && Date.now() - c.fetchedAt.getTime() < 24 * 3600 * 1000;
          if (fresh) {
            series.set(sym, parseJson<Point[]>(c.historyJson, []));
            return;
          }
          try {
            const q = await fetchQuote(ctx, sym);
            await saveQuote(ctx, sym, q);
            series.set(sym, q.history);
          } catch (e) {
            if (c) {
              series.set(sym, parseJson<Point[]>(c.historyJson, []));
              warnings.push(`${sym}: se usa la última lectura guardada (${c.fetchedAt.toISOString().slice(0, 10)}).`);
            } else {
              warnings.push(`${sym}: sin datos (${e instanceof Error ? e.message : "error"}); queda fuera del backtest.`);
            }
          }
        }),
      );
      const usable = tickers.filter((t) => (series.get(t)?.length ?? 0) > args.lookbackWeeks + 10);
      if (!usable.length) throw new Error("Ningún ticker tiene histórico suficiente para esa ventana.");
      if (!series.get(cash)?.length) warnings.push(`Sin datos de ${cash}: la liquidez se modela al 0 %.`);

      const result = backtest({
        rule: args.rule, tickers: usable, cash, series,
        lookback: args.lookbackWeeks, topN: args.topN,
        rebalance: args.rebalanceWeeks, costBps: args.costBps,
        targetVol: args.targetVolPct / 100,
      });
      let runId: number | null = null;
      if (args.save) {
        const [row] = await db.insert(schema.backtestRuns).values({
          strategyId: args.strategyId,
          name: args.name,
          paramsJson: JSON.stringify({
            rule: args.rule, tickers: usable, lookbackWeeks: args.lookbackWeeks,
            topN: args.topN, rebalanceWeeks: args.rebalanceWeeks,
            costBps: args.costBps, cashSymbol: cash, targetVolPct: args.targetVolPct,
          }),
          metricsJson: JSON.stringify(result.metrics),
          curveJson: JSON.stringify(result.curve),
          weightsJson: JSON.stringify(result.weights),
        }).returning();
        runId = row?.id ?? null;
      }
      ctx.invalidateQueries();
      return { runId, metrics: result.metrics, curve: result.curve, weights: result.weights, warnings };
    },
  }),

  deleteRun: defineAction({
    description: "Elimina una ejecución de backtest guardada.",
    request: z.object({ id: z.number().int() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db();
      await db.delete(schema.backtestRuns).where(eq(schema.backtestRuns.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  saveExperiment: defineAction({
    description: "Crea o actualiza un experimento del diario de investigación con su checklist de validación.",
    request: z.object({
      id: z.number().int().nullable(),
      title: z.string().trim().min(1, "Pon un título al experimento").max(160),
      hypothesis: z.string().max(3000),
      mechanism: z.string().max(3000),
      dataNeeded: z.string().max(2000),
      validation: z.record(z.string(), z.boolean()),
      status: z.enum(["idea", "en_curso", "en_validacion", "concluido", "descartado"]),
      resultNotes: z.string().max(4000),
      decision: z.string().max(2000),
      sourceUrl: z.string().max(500),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db();
      const values = {
        title: args.title, hypothesis: args.hypothesis, mechanism: args.mechanism,
        dataNeeded: args.dataNeeded, validationJson: JSON.stringify(args.validation),
        status: args.status, resultNotes: args.resultNotes, decision: args.decision,
        sourceUrl: args.sourceUrl, updatedAt: new Date(),
      };
      let id = args.id;
      if (id) await db.update(schema.experiments).set(values).where(eq(schema.experiments.id, id));
      else {
        const [row] = await db.insert(schema.experiments).values(values).returning();
        id = row?.id ?? 0;
      }
      ctx.invalidateQueries();
      return { id };
    },
  }),

  deleteExperiment: defineAction({
    description: "Elimina un experimento del diario.",
    request: z.object({ id: z.number().int() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db();
      await db.delete(schema.experiments).where(eq(schema.experiments.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  saveModel: defineAction({
    description: "Crea o actualiza una ficha de modelo ML/IA del registro del laboratorio.",
    request: z.object({
      id: z.number().int().nullable(),
      name: z.string().trim().min(1, "Pon un nombre al modelo").max(160),
      family: z.string().trim().min(1).max(80),
      target: z.string().max(1000),
      features: z.string().max(2000),
      validation: z.string().max(2000),
      status: z.enum(["idea", "prototipo", "en_validacion", "en_seguimiento", "retirado"]),
      notes: z.string().max(3000),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db();
      const values = {
        name: args.name, family: args.family, target: args.target,
        features: args.features, validation: args.validation, status: args.status,
        notes: args.notes, updatedAt: new Date(),
      };
      let id = args.id;
      if (id) await db.update(schema.models).set(values).where(eq(schema.models.id, id));
      else {
        const [row] = await db.insert(schema.models).values(values).returning();
        id = row?.id ?? 0;
      }
      ctx.invalidateQueries();
      return { id };
    },
  }),

  deleteModel: defineAction({
    description: "Elimina una ficha de modelo del registro.",
    request: z.object({ id: z.number().int() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db();
      await db.delete(schema.models).where(eq(schema.models.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setReading: defineAction({
    description: "Guarda el estado de lectura y notas de un libro de la bibliografía quant.",
    request: z.object({
      bookKey: z.string().min(1).max(80),
      status: z.enum(["pendiente", "leyendo", "leido", "releyendo"]),
      notes: z.string().max(1000),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db();
      const existing = await db.select().from(schema.reading)
        .where(eq(schema.reading.bookKey, args.bookKey));
      if (existing.length) {
        await db.update(schema.reading)
          .set({ status: args.status, notes: args.notes, updatedAt: new Date() })
          .where(eq(schema.reading.bookKey, args.bookKey));
      } else {
        await db.insert(schema.reading).values({
          bookKey: args.bookKey, status: args.status, notes: args.notes,
        });
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  saveRiskScenario: defineAction({
    description: "Guarda un escenario de estrés con shocks por grupo de activos.",
    request: z.object({
      name: z.string().trim().min(1, "Pon un nombre al escenario").max(120),
      shocks: z.record(z.string(), z.number().min(-90).max(90)),
      notes: z.string().max(1000),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db();
      const [row] = await db.insert(schema.riskScenarios).values({
        name: args.name, shocksJson: JSON.stringify(args.shocks), notes: args.notes,
      }).returning();
      ctx.invalidateQueries();
      return { id: row?.id ?? 0 };
    },
  }),

  deleteRiskScenario: defineAction({
    description: "Elimina un escenario de estrés guardado.",
    request: z.object({ id: z.number().int() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db();
      await db.delete(schema.riskScenarios).where(eq(schema.riskScenarios.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  generateHypothesis: defineAction({
    description:
      "Genera con IA una hipótesis quant falsable sobre un tema, con mecanismo, datos y plan de validación anti-sobreajuste.",
    request: z.object({ theme: z.string().trim().min(3, "Describe el tema").max(300) }),
    response: z.object({
      title: z.string(), hypothesis: z.string(), mechanism: z.string(),
      dataNeeded: z.string(), validationPlan: z.string(), pitfalls: z.string(),
    }),
    async handler(ctx, args) {
      return ctx.inference.complete(
        `Eres un investigador cuantitativo riguroso. Propón UNA hipótesis falsable de inversión cuantitativa sobre este tema: «${args.theme}».
Contexto metodológico: eliminar el sesgo psicológico con reglas; asignación de liquidez explícita; backtest point-in-time, walk-forward y fuera de muestra; corrección por solapamiento (block bootstrap); evitar sobrecontrol (no condicionar en consecuencias como el VIX contemporáneo); distinguir co-movimiento de predicción; regímenes macro (crecimiento, inflación, política, liquidez, riesgo) con HMM en dos etapas.
La hipótesis debe ser comprobable con datos semanales de ETF e índices. Nada de recomendaciones de compra o venta ni promesas de rentabilidad: es un diseño de experimento. Responde en español de España, concreto y sin humo.`,
        {
          schema: z.object({
            title: z.string(), hypothesis: z.string(), mechanism: z.string(),
            dataNeeded: z.string(), validationPlan: z.string(), pitfalls: z.string(),
          }),
          timeout_secs: 120,
        },
      );
    },
  }),

  critiqueExperiment: defineAction({
    description:
      "Critica con IA el diseño de un experimento quant: fugas de información, sobreajuste, solapamiento y mejoras de validación.",
    request: z.object({
      title: z.string().max(300),
      hypothesis: z.string().max(3000),
      mechanism: z.string().max(3000),
      dataNeeded: z.string().max(2000),
    }),
    response: z.object({
      strengths: z.string(), leaks: z.string(), overfitting: z.string(),
      improvements: z.string(), verdict: z.string(),
    }),
    async handler(ctx, args) {
      return ctx.inference.complete(
        `Actúa como revisor escéptico de investigación cuantitativa (estilo López de Prado). Critica este diseño de experimento:
Título: ${args.title}
Hipótesis: ${args.hypothesis}
Mecanismo: ${args.mechanism}
Datos: ${args.dataNeeded}
Busca: fugas de información (look-ahead, point-in-time, sesgo de supervivencia), sobreajuste y minería de datos (nº de pruebas, deflated Sharpe), solapamiento de retornos y n efectivo, sobrecontrol (condicionar en consecuencias), costes y capacidad, y qué validación fuera de muestra lo haría creíble. Español de España, directo y accionable. Sin recomendaciones de inversión.`,
        {
          schema: z.object({
            strengths: z.string(), leaks: z.string(), overfitting: z.string(),
            improvements: z.string(), verdict: z.string(),
          }),
          timeout_secs: 120,
        },
      );
    },
  }),

  searchResearch: defineAction({
    description: "Busca fuentes web (papers, artículos) sobre un tema de investigación quant y devuelve enlaces citados.",
    request: z.object({ query: z.string().trim().min(3, "Escribe qué buscar").max(200) }),
    response: z.object({
      results: z.array(z.object({
        title: z.string(), url: z.string().nullable(),
        source: z.string().nullable(), snippet: z.string().nullable(),
      })),
    }),
    async handler(ctx, args) {
      const res = await ctx.tool.web_search(args.query);
      const content = res.content as unknown as {
        results: { title: string; url: string | null; source: string | null; snippet: string | null }[];
      };
      return {
        results: content.results.slice(0, 8).map((r) => ({
          title: r.title, url: r.url, source: r.source, snippet: r.snippet,
        })),
      };
    },
  }),

  getMacro: defineAction({
    description: "Devuelve la última lectura Macro Monitor guardada o null.",
    request: z.object({}),
    response: z.object({ snapshot: z.unknown().nullable() }),
    async handler(ctx) { return { snapshot: await loadMacro(ctx) }; },
  }),
  refreshMacro: defineAction({
    description: "Descarga FRED/CBOE/GDPNow y recalcula régimen HMM y asignación.",
    request: z.object({}),
    response: z.object({ snapshot: z.unknown() }),
    async handler(ctx) {
      const snapshot = await buildMacroSnapshot();
      await saveMacro(ctx, snapshot);
      ctx.invalidateQueries();
      return { snapshot };
    },
  }),
  runMacroBacktest: defineAction({
    description: "Backtest mensual de la regla Macro Monitor con costes frente a SPY y 60/40.",
    request: z.object({ costBps: z.number().min(0).max(200), save: z.boolean() }),
    response: z.object({
      runId: z.number().nullable(),
      metrics: z.record(z.string(), z.unknown()),
      curve: z.array(z.record(z.string(), z.unknown())),
    }),
    async handler(ctx, args) {
      let snapshot = (await loadMacro(ctx)) as Awaited<ReturnType<typeof buildMacroSnapshot>> | null;
      if (!snapshot) { snapshot = await buildMacroSnapshot(); await saveMacro(ctx, snapshot); }
      const result = await macroBacktest(snapshot, args.costBps);
      let runId: number | null = null;
      if (args.save) {
        const inserted = await ctx.db().insert(schema.backtestRuns).values({
          strategyId: null, name: "Macro Monitor: regla de régimen",
          paramsJson: JSON.stringify({ rule: "macro_regime", costBps: args.costBps }),
          metricsJson: JSON.stringify(result.metrics),
          curveJson: JSON.stringify(result.curve),
          weightsJson: JSON.stringify(Object.entries(snapshot.allocation)
            .map(([symbol, weightPct]) => ({ symbol, weightPct }))),
        }).returning({ id: schema.backtestRuns.id });
        runId = inserted[0]?.id ?? null;
      }
      ctx.invalidateQueries();
      return { runId, metrics: result.metrics as Record<string, unknown>, curve: result.curve };
    },
  }),

  getGradient: defineAction({
    description: "Último cálculo Global Gradiente ML (fases 1-3) guardado o null.",
    request: z.object({}),
    response: z.object({ result: z.unknown().nullable() }),
    async handler(ctx) { return { result: await getStore(ctx, "gradient") }; },
  }),
  computeGradient: defineAction({
    description: "Calcula EMF/KNN/clustering, HRP y liquidez (fases 1-3) con datos reales; opcionalmente guarda el backtest en el laboratorio.",
    request: z.object({
      neighbors: z.number().int().min(3).max(60).default(GRADIENT_DEFAULTS.neighbors),
      clusters: z.number().int().min(2).max(12).default(GRADIENT_DEFAULTS.clusters),
      assets: z.number().int().min(2).max(15).default(GRADIENT_DEFAULTS.assets),
      costBps: z.number().min(0).max(200).default(GRADIENT_DEFAULTS.costBps),
      embargoMonths: z.number().int().min(0).max(36).default(GRADIENT_DEFAULTS.embargoMonths),
      hrpWindow: z.number().int().min(12).max(120).default(GRADIENT_DEFAULTS.hrpWindow),
      maxWeightPct: z.number().min(5).max(100).default(GRADIENT_DEFAULTS.maxWeightPct),
      liquidityLowProb: z.number().min(0).max(90).default(GRADIENT_DEFAULTS.liquidityLowProb),
      liquidityLowInvested: z.number().min(0).max(100).default(GRADIENT_DEFAULTS.liquidityLowInvested),
      liquidityHighProb: z.number().min(10).max(100).default(GRADIENT_DEFAULTS.liquidityHighProb),
      liquidityHighInvested: z.number().min(0).max(100).default(GRADIENT_DEFAULTS.liquidityHighInvested),
      save: z.boolean().default(false),
    }),
    response: z.object({ result: z.unknown(), runId: z.number().nullable() }),
    async handler(ctx, args) {
      const { save, ...params } = args;
      let snapshot = (await loadMacro(ctx)) as Awaited<ReturnType<typeof buildMacroSnapshot>> | null;
      if (!snapshot) { snapshot = await buildMacroSnapshot(); await saveMacro(ctx, snapshot); }
      const result = await computeGradient(snapshot, params);
      await setStore(ctx, "gradient", result);
      let runId: number | null = null;
      if (save) {
        const inserted = await ctx.db().insert(schema.backtestRuns).values({
          strategyId: null, name: "Global Gradiente ML: EMF + HRP + liquidez",
          paramsJson: JSON.stringify({ rule: "global_gradient_ml", ...params }),
          metricsJson: JSON.stringify(result.backtest.metrics),
          curveJson: JSON.stringify(result.backtest.curve),
          weightsJson: JSON.stringify(result.current.weights.map((w) => ({
            symbol: w.symbol, weightPct: w.hrpLiquidityPct }))),
        }).returning({ id: schema.backtestRuns.id });
        runId = inserted[0]?.id ?? null;
      }
      ctx.invalidateQueries();
      return { result, runId };
    },
  }),
  getUniverseStatus: defineAction({
    description: "Estado del universo de acciones fase 4: cobertura por índice y datos cargados.",
    request: z.object({}),
    response: z.object({ status: z.unknown() }),
    async handler(ctx) { return { status: await universeStatus(ctx) }; },
  }),
  refreshUniverse: defineAction({
    description: "Descarga constituyentes de los 7 índices activos (Wikipedia/iShares/SEC) y los deduplica.",
    request: z.object({}),
    response: z.object({ meta: z.unknown() }),
    async handler(ctx) {
      const meta = await saveUniverse(ctx);
      ctx.invalidateQueries();
      return { meta };
    },
  }),
  loadStockPrices: defineAction({
    description: "Carga precios mensuales con Yahoo Finance y descarga CSV pública de Stooq para mercados compatibles; aplica backoff persistente y no consulta tickers extranjeros como .us.",
    request: z.object({ batchSize: z.number().int().min(10).max(1000).default(250) }),
    response: z.object({ progress: z.unknown() }),
    async handler(ctx, args) {
      const progress = await loadPriceBatch(ctx, args.batchSize);
      ctx.invalidateQueries();
      return { progress };
    },
  }),
  loadStockFundamentals: defineAction({
    description: "Carga fundamentales point-in-time: ESEF/XBRL y paquetes oficiales XHTML/iXBRL fuera de EE. UU.; SEC EDGAR para emisores estadounidenses y fallback internacional configurado. Registra errores y reintentos persistentes.",
    request: z.object({ batchSize: z.number().int().min(10).max(500).default(100) }),
    response: z.object({ progress: z.unknown() }),
    async handler(ctx, args) {
      const progress = await loadFundamentalsBatch(ctx, args.batchSize);
      ctx.invalidateQueries();
      return { progress };
    },
  }),
  getForest: defineAction({
    description: "Último resultado Random Forest fase 4 guardado o null.",
    request: z.object({}),
    response: z.object({ result: z.unknown().nullable() }),
    async handler(ctx) { return { result: await getStore(ctx, "forest") }; },
  }),
  startForestJob: defineAction({
    description: "Inicia el entrenamiento Random Forest como trabajo de fondo persistido, con progreso por ejercicio y cancelación cooperativa.",
    request: z.object({
      minYears: z.number().int().min(3).max(12).default(6),
      topN: z.number().int().min(5).max(50).default(20),
      costBps: z.number().min(0).max(200).default(10),
      backtestYears: z.number().int().min(2).max(15).default(8),
      boTrials: z.number().int().min(4).max(30).default(12),
      save: z.boolean().default(false),
    }),
    response: z.object({ jobId: z.string() }),
    async handler(ctx, args) {
      const current = await getStore<{ status?: string }>(ctx, "forest-job");
      if (current?.status === "queued" || current?.status === "running" || current?.status === "cancelling")
        throw new Error("Ya existe un entrenamiento activo; espera a que termine o cancélalo.");
      const { save, ...params } = args;
      const jobId = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
      const controller = new AbortController();
      forestJobControllers.set(jobId, controller);
      const initial = {
        jobId, status: "queued", params, save, progress: {
          phase: "queued", year: 0, completedYears: 0, totalYears: 0,
          message: "Trabajo en cola",
        }, startedAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      };
      await setStore(ctx, "forest-job", initial);
      setTimeout(() => {
        void (async () => {
          try {
            await setStore(ctx, "forest-job", { ...initial, status: "running",
              progress: { ...initial.progress, phase: "starting", message: "Inicializando el motor Random Forest" },
              updatedAt: new Date().toISOString() });
            const result = await runForest(ctx, params, {
              isCancelled: () => controller.signal.aborted,
              onProgress: async (progress) => {
                const latest = await getStore<Record<string, unknown>>(ctx, "forest-job");
                await setStore(ctx, "forest-job", { ...(latest ?? initial), status: "running", progress,
                  updatedAt: new Date().toISOString() });
              },
            });
            await setStore(ctx, "forest", result);
            let runId: number | null = null;
            if (save) {
              const db = ctx.db();
              const inserted = await db.insert(schema.backtestRuns).values({
                strategyId: null, name: "Global Gradiente ML: Random Forest top-" + params.topN,
                paramsJson: JSON.stringify({ rule: "random_forest", ...params }),
                metricsJson: JSON.stringify({ ...result.backtest.metrics, quality: result.quality }),
                curveJson: JSON.stringify(result.backtest.curve),
                weightsJson: JSON.stringify(result.ranking.slice(0, params.topN)
                  .map((r) => ({ symbol: r.symbol, weightPct: 100 / params.topN }))),
              }).returning({ id: schema.backtestRuns.id });
              runId = inserted[0]?.id ?? null;
              await db.insert(schema.models).values({
                name: "Random Forest Global Gradiente ML",
                family: "Random Forest + optimización bayesiana GP-EI",
                target: "Probabilidad de retorno positivo el mes siguiente",
                features: result.featureImportance.map((f) => f.label).join(", "),
                validation: "Walk-forward anual con purga; AUC " + String(result.quality.auc) +
                  ", Brier " + String(result.quality.brier),
                status: "en_validacion", notes: result.limitations.join(" "),
              });
            }
            await setStore(ctx, "forest-job", { ...initial, status: "completed", result, runId,
              progress: { phase: "completed", year: 0, completedYears: 0, totalYears: 0,
                message: "Entrenamiento finalizado correctamente" }, updatedAt: new Date().toISOString() });
          } catch (error) {
            const cancelled = controller.signal.aborted || (error instanceof Error && error.message === "FOREST_JOB_CANCELLED");
            const latest = await getStore<Record<string, unknown>>(ctx, "forest-job");
            await setStore(ctx, "forest-job", { ...(latest ?? initial), status: cancelled ? "cancelled" : "failed",
              error: error instanceof Error ? error.message : String(error), updatedAt: new Date().toISOString() });
          } finally {
            forestJobControllers.delete(jobId);
          }
        })();
      }, 0);
      return { jobId };
    },
  }),
  getForestJob: defineAction({
    description: "Consulta el estado persistido, progreso y resultado del trabajo Random Forest.",
    request: z.object({}),
    response: z.object({ job: z.unknown().nullable() }),
    async handler(ctx) {
      const job = await getStore<Record<string, unknown>>(ctx, "forest-job");
      if (job && (job.status === "running" || job.status === "queued" || job.status === "cancelling")
          && typeof job.jobId === "string" && !forestJobControllers.has(job.jobId)) {
        const interrupted = { ...job, status: "interrupted",
          error: "El proceso del servidor se reinició antes de completar el trabajo.",
          updatedAt: new Date().toISOString() };
        await setStore(ctx, "forest-job", interrupted);
        return { job: interrupted };
      }
      return { job };
    },
  }),
  cancelForestJob: defineAction({
    description: "Solicita la cancelación cooperativa del entrenamiento Random Forest activo.",
    request: z.object({ jobId: z.string().min(1) }),
    response: z.object({ accepted: z.boolean() }),
    async handler(ctx, args) {
      const job = await getStore<Record<string, unknown>>(ctx, "forest-job");
      if (!job || job.jobId !== args.jobId || (job.status !== "running" && job.status !== "queued"))
        return { accepted: false };
      const controller = forestJobControllers.get(args.jobId);
      if (!controller) return { accepted: false };
      controller.abort();
      await setStore(ctx, "forest-job", { ...job, status: "cancelling",
        updatedAt: new Date().toISOString() });
      return { accepted: true };
    },
  }),
  runForest: defineAction({
    description: "Entrena Random Forest + optimización bayesiana walk-forward, ranking top-50 y backtest top-N; opcionalmente guarda en laboratorio y registro de modelos.",
    request: z.object({
      minYears: z.number().int().min(3).max(12).default(6),
      topN: z.number().int().min(5).max(50).default(20),
      costBps: z.number().min(0).max(200).default(10),
      backtestYears: z.number().int().min(2).max(15).default(8),
      boTrials: z.number().int().min(4).max(30).default(12),
      save: z.boolean().default(false),
    }),
    response: z.object({ result: z.unknown(), runId: z.number().nullable() }),
    async handler(ctx, args) {
      const { save, ...params } = args;
      const result = await runForest(ctx, params);
      await setStore(ctx, "forest", result);
      let runId: number | null = null;
      if (save) {
        const db = ctx.db();
        const inserted = await db.insert(schema.backtestRuns).values({
          strategyId: null, name: "Global Gradiente ML: Random Forest top-" + params.topN,
          paramsJson: JSON.stringify({ rule: "random_forest", ...params }),
          metricsJson: JSON.stringify({ ...result.backtest.metrics, quality: result.quality }),
          curveJson: JSON.stringify(result.backtest.curve),
          weightsJson: JSON.stringify(result.ranking.slice(0, params.topN)
            .map((r) => ({ symbol: r.symbol, weightPct: 100 / params.topN }))),
        }).returning({ id: schema.backtestRuns.id });
        runId = inserted[0]?.id ?? null;
        await db.insert(schema.models).values({
          name: "Random Forest Global Gradiente ML",
          family: "Random Forest + optimización bayesiana GP-EI",
          target: "Probabilidad de retorno positivo el mes siguiente",
          features: result.featureImportance.map((f) => f.label).join(", "),
          validation: "Walk-forward anual con purga; AUC " + String(result.quality.auc) +
            ", Brier " + String(result.quality.brier),
          status: "en_validacion",
          notes: result.limitations.join(" "),
        });
      }
      ctx.invalidateQueries();
      return { result, runId };
    },
  }),
} satisfies ActionsModule;

// ---------- Motor de backtest semanal ----------

type BtParams = {
  rule: string;
  tickers: string[];
  cash: string;
  series: Map<string, Point[]>;
  lookback: number;
  topN: number;
  rebalance: number;
  costBps: number;
  targetVol: number;
};


function mean(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
}
function stdev(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1));
}

function metricsFromReturns(rets: number[], years: number) {
  const equity = rets.reduce((a, r) => a * (1 + r), 1);
  const cagr = years > 0 ? equity ** (1 / years) - 1 : 0;
  const vol = stdev(rets) * Math.sqrt(52);
  const downside = stdev(rets.filter((r) => r < 0).concat([0])) * Math.sqrt(52);
  let peak = 1, eq = 1, maxDd = 0;
  for (const r of rets) {
    eq *= 1 + r;
    peak = Math.max(peak, eq);
    maxDd = Math.min(maxDd, eq / peak - 1);
  }
  return {
    totalReturnPct: (equity - 1) * 100,
    cagrPct: cagr * 100,
    volPct: vol * 100,
    sharpe: vol > 0 ? cagr / vol : 0,
    sortino: downside > 0 ? cagr / downside : 0,
    maxDrawdownPct: maxDd * 100,
    calmar: maxDd < 0 ? cagr / Math.abs(maxDd) : 0,
    hitRatePct: rets.length ? (rets.filter((r) => r > 0).length / rets.length) * 100 : 0,
    bestWeekPct: rets.length ? Math.max(...rets) * 100 : 0,
    worstWeekPct: rets.length ? Math.min(...rets) * 100 : 0,
  };
}

function backtest(p: BtParams) {
  // Alinear por fecha común
  const maps = new Map<string, Map<string, number>>();
  for (const [sym, pts] of p.series) {
    maps.set(sym, new Map(pts.map((x) => [x.date, x.close])));
  }
  const allDates = [...(maps.get(p.tickers[0] ?? "")?.keys() ?? [])].sort();
  const dates = allDates.filter((d) =>
    p.tickers.every((t) => maps.get(t)?.has(d)),
  );
  const price = (sym: string, i: number) => maps.get(sym)?.get(dates[i] ?? "") ?? null;
  const cashPrice = (i: number) => {
    const m = maps.get(p.cash);
    if (!m) return null;
    // último cierre disponible hasta la fecha
    let best: number | null = null;
    for (const [d, v] of [...m.entries()].sort()) {
      if (d <= (dates[i] ?? "")) best = v;
      else break;
    }
    return best;
  };

  const start = p.lookback;
  let weights = new Map<string, number>();
  let cashWeight = 1;
  let equity = 1;
  let bench = 1;
  let peak = 1;
  let turnoverTotal = 0;
  let rebalances = 0;
  const rets: number[] = [];
  const benchRets: number[] = [];
  const curve: Record<string, unknown>[] = [];
  const spyMap = maps.get("SPY");

  const signalWeights = (i: number): Map<string, number> => {
    const w = new Map<string, number>();
    const info = p.tickers.map((t) => {
      const closes: number[] = [];
      for (let j = Math.max(0, i - p.lookback); j <= i; j++) {
        const v = price(t, j);
        if (v != null) closes.push(v);
      }
      const last = closes[closes.length - 1] ?? 0;
      const first = closes[0] ?? last;
      const ma = mean(closes.slice(-Math.min(p.lookback, closes.length)));
      const weekly = closes.slice(1).map((c, k) => c / (closes[k] ?? c) - 1);
      const vol = stdev(weekly.slice(-13)) * Math.sqrt(52);
      let gains = 0, losses = 0;
      for (const r of weekly.slice(-14)) {
        if (r > 0) gains += r; else losses -= r;
      }
      const rsi = losses === 0 ? 100 : 100 - 100 / (1 + gains / losses);
      return { t, last, mom: first > 0 ? last / first - 1 : 0, ma, vol, rsi };
    });
    if (p.rule === "trend") {
      const ok = info.filter((x) => x.last > x.ma);
      for (const x of ok) w.set(x.t, ok.length ? 1 / ok.length : 0);
    } else if (p.rule === "momentum") {
      const ranked = info.filter((x) => x.mom > 0).sort((a, b) => b.mom - a.mom).slice(0, p.topN);
      for (const x of ranked) w.set(x.t, ranked.length ? 1 / ranked.length : 0);
    } else if (p.rule === "mean_reversion") {
      const ranked = info.filter((x) => x.rsi < 45).sort((a, b) => a.rsi - b.rsi).slice(0, p.topN);
      for (const x of ranked) w.set(x.t, ranked.length ? 1 / ranked.length : 0);
    } else if (p.rule === "risk_parity") {
      const inv = info.map((x) => ({ t: x.t, v: x.vol > 0.01 ? 1 / x.vol : 0 }));
      const total = inv.reduce((a, x) => a + x.v, 0);
      for (const x of inv) if (total > 0) w.set(x.t, x.v / total);
    } else if (p.rule === "vol_target") {
      const ok = info.filter((x) => x.last > x.ma);
      const portVol = ok.length ? mean(ok.map((x) => x.vol)) / Math.sqrt(Math.max(1, ok.length / 2)) : 0;
      const scale = portVol > 0 ? Math.min(1, p.targetVol / portVol) : 0;
      for (const x of ok) w.set(x.t, ok.length ? scale / ok.length : 0);
    }
    return w;
  };

  for (let i = start; i < dates.length - 1; i++) {
    if ((i - start) % p.rebalance === 0) {
      const next = signalWeights(i);
      const nextCash = Math.max(0, 1 - [...next.values()].reduce((a, b) => a + b, 0));
      let turnover = Math.abs(nextCash - cashWeight);
      for (const t of p.tickers) turnover += Math.abs((next.get(t) ?? 0) - (weights.get(t) ?? 0));
      turnover /= 2;
      turnoverTotal += turnover;
      rebalances++;
      equity *= 1 - turnover * (p.costBps / 10000);
      weights = next;
      cashWeight = nextCash;
    }
    let r = 0;
    for (const [t, w] of weights) {
      const a = price(t, i), b = price(t, i + 1);
      if (a && b) r += w * (b / a - 1);
    }
    const ca = cashPrice(i), cb = cashPrice(i + 1);
    if (ca && cb && cashWeight > 0) r += cashWeight * (cb / ca - 1);
    equity *= 1 + r;
    rets.push(r);
    peak = Math.max(peak, equity);
    let br = 0;
    if (spyMap) {
      const a = spyMap.get(dates[i] ?? ""), b = spyMap.get(dates[i + 1] ?? "");
      if (a && b) br = b / a - 1;
    }
    bench *= 1 + br;
    benchRets.push(br);
    curve.push({
      date: dates[i + 1],
      equity: Math.round(equity * 10000) / 100,
      benchmark: Math.round(bench * 10000) / 100,
      drawdown: Math.round((equity / peak - 1) * 10000) / 100,
    });
  }

  const years = rets.length / 52;
  const split = Math.floor(rets.length * 0.6);
  const metrics = {
    ...metricsFromReturns(rets, years),
    benchmark: metricsFromReturns(benchRets, years),
    inSample: metricsFromReturns(rets.slice(0, split), split / 52),
    outOfSample: metricsFromReturns(rets.slice(split), (rets.length - split) / 52),
    splitDate: dates[start + split] ?? null,
    startDate: dates[start] ?? null,
    endDate: dates[dates.length - 1] ?? null,
    weeks: rets.length,
    rebalances,
    avgTurnoverPct: rebalances ? (turnoverTotal / rebalances) * 100 : 0,
    cashWeightPct: cashWeight * 100,
  };
  const lastWeights = signalWeights(dates.length - 1);
  const weightsOut = p.tickers.map((t) => ({
    symbol: t,
    weightPct: Math.round((lastWeights.get(t) ?? 0) * 1000) / 10,
  }));
  weightsOut.push({
    symbol: p.cash,
    weightPct: Math.round(Math.max(0, 1 - [...lastWeights.values()].reduce((a, b) => a + b, 0)) * 1000) / 10,
  });
  return { metrics, curve, weights: weightsOut 
};
}

