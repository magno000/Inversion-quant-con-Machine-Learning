import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

const ts = (name: string) =>
  integer(name, { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date());

export const instruments = sqliteTable("instruments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  symbol: text("symbol").notNull().unique(),
  label: text("label").notNull(),
  grp: text("grp").notNull(),
  sort: integer("sort").notNull().default(0),
  createdAt: ts("created_at"),
});

export const quotes = sqliteTable("quotes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  symbol: text("symbol").notNull().unique(),
  name: text("name").notNull(),
  price: real("price"),
  currency: text("currency"),
  changePercent: real("change_percent"),
  asOf: text("as_of"),
  historyJson: text("history_json").notNull().default("[]"),
  fetchedAt: ts("fetched_at"),
});

export const strategies = sqliteTable("strategies", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  rule: text("rule").notNull(),
  tickersJson: text("tickers_json").notNull(),
  lookbackWeeks: integer("lookback_weeks").notNull(),
  topN: integer("top_n").notNull(),
  rebalanceWeeks: integer("rebalance_weeks").notNull(),
  costBps: real("cost_bps").notNull(),
  cashSymbol: text("cash_symbol").notNull(),
  targetVolPct: real("target_vol_pct").notNull().default(10),
  hypothesis: text("hypothesis").notNull().default(""),
  status: text("status").notNull().default("idea"),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
});

export const backtestRuns = sqliteTable("backtest_runs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  strategyId: integer("strategy_id"),
  name: text("name").notNull(),
  paramsJson: text("params_json").notNull(),
  metricsJson: text("metrics_json").notNull(),
  curveJson: text("curve_json").notNull(),
  weightsJson: text("weights_json").notNull(),
  createdAt: ts("created_at"),
});

export const experiments = sqliteTable("experiments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  hypothesis: text("hypothesis").notNull().default(""),
  mechanism: text("mechanism").notNull().default(""),
  dataNeeded: text("data_needed").notNull().default(""),
  validationJson: text("validation_json").notNull().default("{}"),
  status: text("status").notNull().default("idea"),
  resultNotes: text("result_notes").notNull().default(""),
  decision: text("decision").notNull().default(""),
  sourceUrl: text("source_url").notNull().default(""),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
});

export const models = sqliteTable("models", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  family: text("family").notNull(),
  target: text("target").notNull().default(""),
  features: text("features").notNull().default(""),
  validation: text("validation").notNull().default(""),
  status: text("status").notNull().default("idea"),
  notes: text("notes").notNull().default(""),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
});

export const reading = sqliteTable("reading", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  bookKey: text("book_key").notNull().unique(),
  status: text("status").notNull().default("pendiente"),
  notes: text("notes").notNull().default(""),
  updatedAt: ts("updated_at"),
});

export const riskScenarios = sqliteTable("risk_scenarios", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  shocksJson: text("shocks_json").notNull(),
  notes: text("notes").notNull().default(""),
  createdAt: ts("created_at"),
});

export const macroSeries = sqliteTable("macro_series", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  seriesId: text("series_id").notNull().unique(),
  readingJson: text("reading_json").notNull().default("{}"),
  updatedAt: ts("updated_at"),
});
export const macroSnapshot = sqliteTable("macro_snapshot", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  key: text("key").notNull().unique(),
  snapshotJson: text("snapshot_json").notNull().default("{}"),
  updatedAt: ts("updated_at"),
});

export const gradientStore = sqliteTable("gradient_store", {
  key: text("key").primaryKey(),
  json: text("json").notNull().default("{}"),
  updatedAt: ts("updated_at"),
});
export const stockData = sqliteTable("stock_data", {
  symbol: text("symbol").primaryKey(),
  name: text("name").notNull().default(""),
  indicesJson: text("indices_json").notNull().default("[]"),
  sector: text("sector").notNull().default(""),
  currency: text("currency"),
  pricesJson: text("prices_json").notNull().default("{}"),
  fundamentalsJson: text("fundamentals_json").notNull().default("null"),
  priceStatus: text("price_status").notNull().default("pending"),
  priceError: text("price_error"),
  updatedAt: ts("updated_at"),
});
