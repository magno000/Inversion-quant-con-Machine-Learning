import { z } from "zod";
import type { Db } from "./db.js";
import { aiComplete, financeTicker, webSearch } from "./providers.js";
import * as schema from "./schema.js";

export { z };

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

export const refreshStatusSchema = z.object({
  state: z.enum(["idle", "running", "ok", "partial", "error"]),
  lastAttemptAt: z.string().nullable(),
  lastUpdatedAt: z.string().nullable(),
  error: z.string().nullable(),
  items: z.record(
    z.string(),
    z.object({
      ok: z.boolean(),
      error: z.string().nullable(),
      updatedAt: z.string().nullable(),
    }),
  ),
});

export type Ctx = {
  db: () => Db;
  tool: {
    finance_ticker: typeof financeTicker;
    web_search: typeof webSearch;
  };
  inference: {
    complete: typeof aiComplete;
  };
  invalidateQueries: () => void;
};

export function createCtx(db: Db): Ctx {
  return {
    db: () => db,
    tool: { finance_ticker: financeTicker, web_search: webSearch },
    inference: { complete: aiComplete },
    // En standalone no hay caché de consultas del servidor que invalidar:
    // el cliente refresca su estado tras cada mutación.
    invalidateQueries: () => undefined,
  };
}

export type ActionDef<Req, Res> = {
  description: string;
  request: z.ZodType<Req>;
  response: z.ZodType<Res>;
  handler: (ctx: Ctx, args: Req) => Promise<Res>;
};

export function defineAction<Req, Res>(def: ActionDef<Req, Res>): ActionDef<Req, Res> {
  return def;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ActionsModule = Record<string, ActionDef<any, any>>;

const statuses = new Map<string, RefreshStatus>();

function emptyStatus(): RefreshStatus {
  return {
    state: "idle",
    lastAttemptAt: null,
    lastUpdatedAt: null,
    error: null,
    items: {},
  };
}

export async function refreshStatus(ctx: Ctx, key: string): Promise<RefreshStatus> {
  const current = statuses.get(key);
  if (current && current.state !== "idle") return current;
  // Tras un reinicio, deriva la última actualización de las cotizaciones.
  try {
    const db = ctx.db();
    const rows = await db.select().from(schema.quotes);
    if (rows.length) {
      const last = rows.reduce(
        (a, r) => (r.fetchedAt > a ? r.fetchedAt : a),
        rows[0]?.fetchedAt ?? new Date(0),
      );
      const derived: RefreshStatus = {
        state: "ok",
        lastAttemptAt: last.toISOString(),
        lastUpdatedAt: last.toISOString(),
        error: null,
        items: Object.fromEntries(
          rows.map((r) => [
            r.symbol,
            { ok: true, error: null, updatedAt: r.fetchedAt.toISOString() },
          ]),
        ),
      };
      statuses.set(key, derived);
      return derived;
    }
  } catch {
    // La base de datos aún no está lista; se devuelve estado vacío.
  }
  return current ?? emptyStatus();
}

export async function refreshEach<TItem, TValue>(
  ctx: Ctx,
  key: string,
  opts: {
    items: TItem[];
    onlyItems?: boolean;
    itemKey: (item: TItem) => string;
    label: string;
    fetch: (item: TItem) => Promise<TValue>;
    save: (item: TItem, value: TValue) => Promise<void>;
  },
): Promise<RefreshStatus> {
  const previous = await refreshStatus(ctx, key);
  if (previous.state === "running") return previous;
  const status: RefreshStatus = {
    state: "running",
    lastAttemptAt: new Date().toISOString(),
    lastUpdatedAt: previous.lastUpdatedAt,
    error: null,
    items: opts.onlyItems ? { ...previous.items } : {},
  };
  statuses.set(key, status);

  const concurrency = Math.max(
    1,
    Math.min(8, Number(process.env.FINANCE_CONCURRENCY ?? 4) || 4),
  );
  let index = 0;
  let failures = 0;
  const workers = Array.from({ length: Math.min(concurrency, opts.items.length) }, async () => {
    while (index < opts.items.length) {
      const item = opts.items[index++];
      if (!item) continue;
      const itemKey = opts.itemKey(item);
      try {
        const value = await opts.fetch(item);
        await opts.save(item, value);
        status.items[itemKey] = {
          ok: true,
          error: null,
          updatedAt: new Date().toISOString(),
        };
      } catch (e) {
        failures++;
        status.items[itemKey] = {
          ok: false,
          error: e instanceof Error ? e.message : "Error desconocido",
          updatedAt: previous.items[itemKey]?.updatedAt ?? null,
        };
      }
    }
  });
  await Promise.all(workers);

  const succeeded = opts.items.length - failures;
  status.state =
    failures === 0 ? "ok" : succeeded > 0 ? "partial" : "error";
  status.error =
    failures > 0
      ? `${failures} de ${opts.items.length} ${opts.label} no se pudieron actualizar`
      : null;
  if (succeeded > 0) status.lastUpdatedAt = new Date().toISOString();
  statuses.set(key, status);
  return status;
}
