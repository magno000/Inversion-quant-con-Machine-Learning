import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import * as schema from "./schema.js";

export type Db = BetterSQLite3Database<typeof schema>;

const MIGRATION = `
CREATE TABLE IF NOT EXISTS instruments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  symbol TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  grp TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS quotes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  symbol TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  price REAL,
  currency TEXT,
  change_percent REAL,
  as_of TEXT,
  history_json TEXT NOT NULL DEFAULT '[]',
  fetched_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS strategies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  rule TEXT NOT NULL,
  tickers_json TEXT NOT NULL,
  lookback_weeks INTEGER NOT NULL,
  top_n INTEGER NOT NULL,
  rebalance_weeks INTEGER NOT NULL,
  cost_bps REAL NOT NULL,
  cash_symbol TEXT NOT NULL,
  target_vol_pct REAL NOT NULL DEFAULT 10,
  hypothesis TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'idea',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS backtest_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  strategy_id INTEGER,
  name TEXT NOT NULL,
  params_json TEXT NOT NULL,
  metrics_json TEXT NOT NULL,
  curve_json TEXT NOT NULL,
  weights_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS experiments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  hypothesis TEXT NOT NULL DEFAULT '',
  mechanism TEXT NOT NULL DEFAULT '',
  data_needed TEXT NOT NULL DEFAULT '',
  validation_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'idea',
  result_notes TEXT NOT NULL DEFAULT '',
  decision TEXT NOT NULL DEFAULT '',
  source_url TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS models (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  family TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT '',
  features TEXT NOT NULL DEFAULT '',
  validation TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'idea',
  notes TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS reading (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  book_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pendiente',
  notes TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS risk_scenarios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  shocks_json TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS macro_series (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  series_id TEXT NOT NULL UNIQUE,
  reading_json TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS macro_snapshot (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  snapshot_json TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS gradient_store (
  key TEXT PRIMARY KEY,
  json TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS stock_data (
  symbol TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  indices_json TEXT NOT NULL DEFAULT '[]',
  sector TEXT NOT NULL DEFAULT '',
  currency TEXT,
  prices_json TEXT NOT NULL DEFAULT '{}',
  fundamentals_json TEXT NOT NULL DEFAULT 'null',
  price_status TEXT NOT NULL DEFAULT 'pending',
  price_error TEXT,
  updated_at INTEGER NOT NULL
);
`;

export function createDb(): Db {
  const configured = process.env.DATABASE_PATH?.trim();
  const path = configured
    ? resolve(configured)
    : resolve(process.cwd(), "data", "quant.db");
  mkdirSync(dirname(path), { recursive: true });
  const sqlite = new Database(path);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.exec(MIGRATION);
  return drizzle(sqlite, { schema });
}
