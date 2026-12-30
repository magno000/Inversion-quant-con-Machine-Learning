import { z } from "zod";

// Adaptadores de servicios externos. Ninguno inventa datos: si el proveedor
// no está configurado o falla, lanza un error claro que la UI muestra.

type FinanceInstrument = {
  name: string;
  price: number | null;
  currency: string | null;
  change_percent: number | null;
  as_of: string | null;
  history: { points: { date: string; close: number }[] };
};

function timeoutSignal(ms: number): AbortSignal {
  return AbortSignal.timeout(ms);
}

function mappedSymbol(symbol: string): string | null {
  const rawMap = process.env.FINANCE_SYMBOL_MAP?.trim();
  if (!rawMap) return null;
  try {
    const map = JSON.parse(rawMap) as Record<string, string>;
    return map[symbol.toUpperCase()] ?? null;
  } catch {
    throw new Error("FINANCE_SYMBOL_MAP no es JSON válido");
  }
}

function stooqSymbol(symbol: string): string {
  const mapped = mappedSymbol(symbol);
  if (mapped) return mapped.toLowerCase();
  const s = symbol.trim().toLowerCase();
  if (!s) throw new Error("Ticker vacío");
  // Stooq usa sufijos de mercado (spy.us, cspx.uk...). Sin sufijo se asume
  // EE. UU.; para otros mercados usa FINANCE_SYMBOL_MAP, p. ej.
  // {"CSPX":"cspx.uk","XEON":"xeon.de"}.
  return s.includes(".") || s.startsWith("^") ? s : `${s}.us`;
}


async function yahooTicker(
  symbol: string,
  opts: { interval: string; since: string },
): Promise<{ content: { instrument: FinanceInstrument | null } }> {
  const mapped = mappedSymbol(symbol) ?? symbol.trim().toUpperCase();
  const period1 = Math.floor(new Date(`${opts.since}T00:00:00Z`).getTime() / 1000);
  const period2 = Math.floor(Date.now() / 1000);
  const base = (process.env.YAHOO_BASE_URL ?? "https://query1.finance.yahoo.com").replace(/\/$/, "");
  const url = `${base}/v8/finance/chart/${encodeURIComponent(mapped)}?period1=${period1}&period2=${period2}&interval=1wk&events=div%2Csplits`;
  let res: Response;
  try {
    res = await fetch(url, {
      signal: timeoutSignal(20_000),
      headers: {
        "user-agent":
          "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
        accept: "application/json",
      },
    });
  } catch (e) {
    throw new Error(
      `No se pudo contactar con Yahoo Finance para ${symbol}: ${e instanceof Error ? e.message : "error de red"}`,
    );
  }
  if (!res.ok) {
    throw new Error(
      `Yahoo Finance respondió ${res.status} para ${symbol} (${mapped}). Revisa el ticker o FINANCE_SYMBOL_MAP.`,
    );
  }
  const data = (await res.json()) as {
    chart?: {
      result?: {
        meta?: {
          currency?: string;
          regularMarketPrice?: number;
          regularMarketTime?: number;
          longName?: string;
          shortName?: string;
        };
        timestamp?: number[];
        indicators?: {
          quote?: { close?: (number | null)[] }[];
          adjclose?: { adjclose?: (number | null)[] }[];
        };
      }[];
      error?: { description?: string } | null;
    };
  };
  const result = data.chart?.result?.[0];
  if (!result) {
    throw new Error(
      `Yahoo Finance no devolvió histórico para ${symbol} (${mapped})${data.chart?.error?.description ? `: ${data.chart.error.description}` : ""}`,
    );
  }
  const timestamps = result.timestamp ?? [];
  const adjusted = result.indicators?.adjclose?.[0]?.adjclose;
  const closes = adjusted ?? result.indicators?.quote?.[0]?.close ?? [];
  const points = timestamps
    .map((ts, i) => ({
      date: new Date(ts * 1000).toISOString().slice(0, 10),
      close: closes[i] ?? Number.NaN,
    }))
    .filter(
      (pt) =>
        Number.isFinite(pt.close) && pt.close > 0 && pt.date >= opts.since,
    )
    .sort((a, b) => a.date.localeCompare(b.date));
  if (!points.length) {
    throw new Error(`Histórico vacío para ${symbol} (${mapped}) desde ${opts.since}`);
  }
  const last = points[points.length - 1];
  const prev = points[points.length - 2];
  const meta = result.meta ?? {};
  return {
    content: {
      instrument: {
        name: meta.longName ?? meta.shortName ?? symbol.toUpperCase(),
        price: meta.regularMarketPrice ?? last?.close ?? null,
        currency: meta.currency ?? null,
        change_percent:
          last && prev ? (last.close / prev.close - 1) * 100 : null,
        as_of: meta.regularMarketTime
          ? new Date(meta.regularMarketTime * 1000).toISOString()
          : (last?.date ?? null),
        history: { points },
      },
    },
  };
}

export async function financeTicker(
  symbol: string,
  opts: { interval: string; since: string },
): Promise<{ content: { instrument: FinanceInstrument | null } }> {
  const provider = (process.env.FINANCE_PROVIDER ?? "yahoo").toLowerCase();
  if (provider === "none") {
    throw new Error(
      "Proveedor financiero desactivado (FINANCE_PROVIDER=none). Configura FINANCE_PROVIDER=yahoo para descargar datos.",
    );
  }
  if (provider === "yahoo") return yahooTicker(symbol, opts);
  if (provider !== "stooq") {
    throw new Error(
      `FINANCE_PROVIDER="${provider}" no soportado. Valores: yahoo, stooq, none.`,
    );
  }
  if (opts.interval !== "1w") {
    throw new Error(`Intervalo no soportado por el adaptador Stooq: ${opts.interval}`);
  }
  const base = (process.env.STOOQ_BASE_URL ?? "https://stooq.com").replace(/\/$/, "");
  const mapped = stooqSymbol(symbol);
  const url = `${base}/q/d/l/?s=${encodeURIComponent(mapped)}&i=w`;
  let res: Response;
  try {
    res = await fetch(url, {
      signal: timeoutSignal(20_000),
      headers: { "user-agent": "InversionQuant/1.0 (+https://github.com/magno000/Inversion-quant-con-Machine-Learning)" },
    });
  } catch (e) {
    throw new Error(
      `No se pudo contactar con Stooq para ${symbol}: ${e instanceof Error ? e.message : "error de red"}`,
    );
  }
  if (!res.ok) throw new Error(`Stooq respondió ${res.status} para ${symbol} (${mapped})`);
  const csv = await res.text();
  const lines = csv.trim().split(/\r?\n/);
  const header = lines[0]?.toLowerCase() ?? "";
  if (!header.startsWith("date,")) {
    throw new Error(
      `Stooq no devolvió histórico para ${symbol} (${mapped}). Revisa el ticker o FINANCE_SYMBOL_MAP.`,
    );
  }
  const points = lines
    .slice(1)
    .map((line) => {
      const [date, , , , close] = line.split(",");
      return { date: date ?? "", close: Number(close) };
    })
    .filter(
      (p) =>
        /^\d{4}-\d{2}-\d{2}$/.test(p.date) &&
        Number.isFinite(p.close) &&
        p.close > 0 &&
        p.date >= opts.since,
    )
    .sort((a, b) => a.date.localeCompare(b.date));
  if (!points.length) {
    throw new Error(`Histórico vacío para ${symbol} (${mapped}) desde ${opts.since}`);
  }
  const last = points[points.length - 1];
  const prev = points[points.length - 2];
  return {
    content: {
      instrument: {
        name: symbol.toUpperCase(),
        price: last?.close ?? null,
        currency: mapped.endsWith(".us") ? "USD" : null,
        change_percent:
          last && prev ? (last.close / prev.close - 1) * 100 : null,
        as_of: last?.date ?? null,
        history: { points },
      },
    },
  };
}

export async function webSearch(query: string): Promise<{
  content: {
    results: {
      title: string;
      url: string | null;
      source: string | null;
      snippet: string | null;
    }[];
  };
}> {
  const key = process.env.BRAVE_SEARCH_API_KEY?.trim();
  if (!key) {
    throw new Error(
      "Búsqueda web no configurada: define BRAVE_SEARCH_API_KEY en el servidor para activar esta función.",
    );
  }
  const url = new URL("https://api.search.brave.com/res/v1/web/search");
  url.searchParams.set("q", query);
  url.searchParams.set("count", "8");
  const res = await fetch(url, {
    signal: timeoutSignal(20_000),
    headers: {
      accept: "application/json",
      "x-subscription-token": key,
    },
  });
  if (!res.ok) {
    throw new Error(`Brave Search respondió ${res.status}. Revisa BRAVE_SEARCH_API_KEY y tu cuota.`);
  }
  const data = (await res.json()) as {
    web?: {
      results?: {
        title?: string;
        url?: string;
        description?: string;
        profile?: { name?: string };
        meta_url?: { hostname?: string };
      }[];
    };
  };
  return {
    content: {
      results: (data.web?.results ?? []).slice(0, 8).map((r) => ({
        title: r.title ?? "Sin título",
        url: r.url ?? null,
        source: r.profile?.name ?? r.meta_url?.hostname ?? null,
        snippet: r.description ?? null,
      })),
    },
  };
}

export async function aiComplete<T>(
  prompt: string,
  opts: { schema: z.ZodType<T>; timeout_secs?: number },
): Promise<T> {
  const key = process.env.AI_API_KEY?.trim();
  const model = process.env.AI_MODEL?.trim();
  if (!key || !model) {
    throw new Error(
      "IA no configurada: define AI_API_KEY y AI_MODEL en el servidor (proveedor compatible con OpenAI) para activar esta función.",
    );
  }
  const base = (process.env.AI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, "");
  const shape = (opts.schema as { shape?: Record<string, unknown> }).shape;
  const keys = shape ? Object.keys(shape) : [];
  const fullPrompt = keys.length
    ? `${prompt}\n\nDevuelve un objeto JSON con exactamente estas claves, todas con texto en español: ${keys.join(", ")}.`
    : prompt;
  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    signal: timeoutSignal((opts.timeout_secs ?? 120) * 1000),
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.4,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content:
            "Responde solo con un objeto JSON válido que cumpla exactamente las claves pedidas en el mensaje del usuario. Sin markdown ni texto fuera del JSON.",
        },
        { role: "user", content: fullPrompt },
      ],
    }),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    throw new Error(
      `El proveedor de IA respondió ${res.status}. Revisa AI_BASE_URL, AI_MODEL y AI_API_KEY.${detail ? ` Detalle: ${detail}` : ""}`,
    );
  }
  const data = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error("El proveedor de IA no devolvió contenido");
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error("El proveedor de IA no devolvió JSON válido");
  }
  const result = opts.schema.safeParse(parsed);
  if (!result.success) {
    throw new Error(
      `La respuesta de IA no cumple el formato esperado: ${result.error.issues.map((i) => i.path.join(".")).join(", ")}`,
    );
  }
  return result.data;
}
