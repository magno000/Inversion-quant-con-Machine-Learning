import "./env.js";
import express, { type NextFunction, type Request, type Response } from "express";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { timingSafeEqual } from "node:crypto";
import { Actions } from "./actions.js";
import { createDb } from "./db.js";
import { createCtx } from "./runtime.js";

const app = express();
const db = createDb();
const ctx = createCtx(db);
const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? "0.0.0.0";

app.disable("x-powered-by");
app.use(express.json({ limit: "1mb" }));

// Cabeceras básicas de seguridad. Si despliegas tras un proxy inverso,
// termina TLS allí y conserva estas cabeceras.
app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("referrer-policy", "strict-origin-when-cross-origin");
  res.setHeader("x-frame-options", "SAMEORIGIN");
  next();
});

const READ_ONLY = new Set(["getState", "getMacro", "getGradient", "getUniverseStatus", "getForest"]);
const EXPENSIVE = new Set([
  "refreshPanel",
  "populatePanel",
  "addInstrument",
  "runBacktest",
  "generateHypothesis",
  "critiqueExperiment",
  "searchResearch",
  "refreshMacro",
  "runMacroBacktest",
  "computeGradient",
  "refreshUniverse",
  "loadStockPrices",
  "loadStockFundamentals",
  "runForest",
]);

function tokenMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Límite sencillo en memoria para acciones caras (por IP y acción).
const buckets = new Map<string, number[]>();
function rateLimited(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const hits = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  hits.push(now);
  buckets.set(key, hits);
  return hits.length > max;
}

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    service: "inversion-quant-con-machine-learning",
    financeProvider: process.env.FINANCE_PROVIDER ?? "yahoo",
    aiConfigured: Boolean(process.env.AI_API_KEY && process.env.AI_MODEL),
    searchConfigured: Boolean(process.env.BRAVE_SEARCH_API_KEY),
    fredKeyConfigured: Boolean(process.env.FRED_API_KEY),
    writeProtected: Boolean(process.env.ADMIN_TOKEN),
  });
});

app.post("/api/actions/:action", async (req, res) => {
  const name = req.params.action ?? "";
  const action = (Actions as Record<string, (typeof Actions)[keyof typeof Actions]>)[name];
  if (!action) {
    res.status(404).json({ ok: false, error: `Acción desconocida: ${name}` });
    return;
  }

  const adminToken = process.env.ADMIN_TOKEN?.trim();
  if (adminToken && !READ_ONLY.has(name)) {
    const provided = req.header("x-admin-token") ?? "";
    if (!tokenMatches(provided, adminToken)) {
      res.status(401).json({
        ok: false,
        error: "Acción protegida: falta un ADMIN_TOKEN válido.",
      });
      return;
    }
  }

  if (EXPENSIVE.has(name)) {
    const max = Number(process.env.EXPENSIVE_RATE_LIMIT_PER_HOUR ?? 60) || 60;
    if (rateLimited(`${req.ip}:${name}`, max, 60 * 60 * 1000)) {
      res.status(429).json({
        ok: false,
        error: "Demasiadas peticiones de esta acción; espera un poco.",
      });
      return;
    }
  }

  const parsed = action.request.safeParse(req.body?.args ?? {});
  if (!parsed.success) {
    res.status(400).json({
      ok: false,
      error: parsed.error.issues
        .map((i) => `${i.path.join(".") || "args"}: ${i.message}`)
        .join("; "),
    });
    return;
  }

  try {
    const data = await action.handler(ctx, parsed.data as never);
    const checked = action.response.safeParse(data);
    if (!checked.success) {
      console.error(`Respuesta inválida en ${name}`, checked.error.issues);
      res.status(500).json({ ok: false, error: "Respuesta interna inválida" });
      return;
    }
    res.json({ ok: true, data: checked.data });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Error interno";
    console.error(`Error en acción ${name}:`, message);
    res.status(500).json({ ok: false, error: message });
  }
});

// Frontend compilado (npm run build). En desarrollo usa Vite en :5173.
const clientDist = resolve(process.cwd(), "client", "dist");
if (existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get(/^(?!\/api\/).*/, (_req, res) => {
    res.sendFile(resolve(clientDist, "index.html"));
  });
} else {
  app.get("/", (_req, res) => {
    res
      .status(503)
      .send("Frontend no compilado. Ejecuta npm run build o npm run dev.");
  });
}

const server = app.listen(port, host, () => {
  console.log(`Inversión quant escuchando en http://${host}:${port}`);
  void scheduleAutoRefresh();
});

async function scheduleAutoRefresh(): Promise<void> {
  if ((process.env.AUTO_REFRESH ?? "true").toLowerCase() === "false") return;
  const hours = Math.max(1, Number(process.env.AUTO_REFRESH_HOURS ?? 24) || 24);
  const run = async () => {
    try {
      const state = await Actions.getState.handler(ctx, {});
      const last = state.status.lastUpdatedAt
        ? new Date(state.status.lastUpdatedAt).getTime()
        : 0;
      const stale = Date.now() - last > hours * 60 * 60 * 1000;
      const empty = state.instruments.every((i) => !i.quote);
      if (empty || stale) {
        try { await Actions.refreshMacro.handler(ctx, {}); console.log("Macro Monitor actualizado"); }
        catch (e) { console.error("Macro Monitor:", e instanceof Error ? e.message : e); }
        console.log("Actualizando panel de instrumentos…");
        const result = await Actions.refreshPanel.handler(ctx, {});
        console.log(
          `Panel: ${result.status.state}${result.status.error ? ` (${result.status.error})` : ""}`,
        );
      }
    } catch (e) {
      console.error(
        "Actualización automática fallida:",
        e instanceof Error ? e.message : e,
      );
    }
  };
  // Primera comprobación tras arrancar; después, cada hora se revisa si toca.
  setTimeout(() => void run(), 2_000).unref();
  setInterval(() => void run(), 60 * 60 * 1000).unref();
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
