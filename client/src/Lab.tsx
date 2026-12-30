import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Area, AreaChart, CartesianGrid, Line, LineChart, ReferenceLine,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import {
  BookOpen, BrainCircuit, FlaskConical, Play, Plus, Save, Scale,
  Search, Sparkles, Trash2,
} from "lucide-react";
import { api, type ApiResponse } from "./api";

import {
  RULE_LABELS, STATUS_LABELS, computeSignals, fmtDate, fmtNum, fmtPct,
  weeklyReturns, type Experiment, type Model, type State, type Strategy,
} from "./lib";

type BacktestResult = ApiResponse<typeof api, "runBacktest">;
type Metrics = Record<string, unknown>;

const num = (m: Metrics | undefined, k: string) =>
  typeof m?.[k] === "number" ? (m[k] as number) : null;

const TEMPLATES: { name: string; rule: Strategy["rule"]; tickers: string[]; lookback: number; topN: number; rebalance: number; hypothesis: string }[] = [
  {
    name: "Tendencia global con liquidez", rule: "trend",
    tickers: ["SPY", "QQQ", "IWM", "FEZ", "EEM", "EWJ", "GLD", "TLT"],
    lookback: 40, topN: 8, rebalance: 4,
    hypothesis: "Mantener solo activos sobre su media de 40 semanas y aparcar el resto en liquidez reduce las caídas profundas sin renunciar a la mayor parte de la subida (asignación de liquidez como decisión, no como residuo).",
  },
  {
    name: "Momentum dual entre regiones", rule: "momentum",
    tickers: ["SPY", "QQQ", "FEZ", "EEM", "EWJ", "EWZ", "GLD", "SLV"],
    lookback: 26, topN: 3, rebalance: 4,
    hypothesis: "Los 3 activos con mejor momentum de 26 semanas, solo si es positivo en términos absolutos, capturan persistencia regional; si ninguno es positivo, todo a liquidez.",
  },
  {
    name: "Factores con volatilidad objetivo", rule: "vol_target",
    tickers: ["MTUM", "VLUE", "VUG", "QUAL", "USMV"],
    lookback: 40, topN: 5, rebalance: 4,
    hypothesis: "Escalar la exposición a factores según su volatilidad realizada mantiene el riesgo cerca del objetivo y evita que un factor volátil domine la cartera.",
  },
  {
    name: "Paridad de riesgo multi-activo", rule: "risk_parity",
    tickers: ["SPY", "TLT", "GLD", "EEM", "HYG"],
    lookback: 26, topN: 5, rebalance: 4,
    hypothesis: "Ponderar en inversa a la volatilidad reparte el riesgo entre bolsa, duración, oro y crédito en lugar de concentrarlo en la bolsa.",
  },
  {
    name: "Reversión en sectores", rule: "mean_reversion",
    tickers: ["XLK", "XLE", "XLU", "XLF", "XLV", "XLI"],
    lookback: 14, topN: 2, rebalance: 2,
    hypothesis: "Comprar los sectores más sobrevendidos (RSI semanal < 45) captura reversión de corto plazo; riesgo: atrapar cuchillos en tendencias bajistas estructurales.",
  },
];

const VALIDATION_ITEMS: { key: string; label: string; hint: string }[] = [
  { key: "point_in_time", label: "Point-in-time", hint: "Solo datos publicados hasta cada fecha, con sus retardos de publicación." },
  { key: "walk_forward", label: "Walk-forward", hint: "Parámetros estimados solo con el pasado; nunca re-etiquetar con el modelo de hoy." },
  { key: "oos", label: "Fuera de muestra", hint: "Periodo de prueba no usado para elegir reglas ni parámetros." },
  { key: "overlap", label: "Solapamiento corregido", hint: "Block bootstrap y n efectivo en retornos solapados (3-6 meses)." },
  { key: "costs", label: "Costes y rotación", hint: "Comisiones, horquillas y rotación realistas; capacidad." },
  { key: "multiple_testing", label: "Pruebas múltiples", hint: "Registrar cuántas variantes se probaron; desconfiar del mejor backtest." },
  { key: "overcontrol", label: "Sin sobrecontrol", hint: "No condicionar en consecuencias (VIX o crédito contemporáneos) como si fueran causas." },
  { key: "regime", label: "Por regímenes", hint: "Resultados separados por régimen; una beta estática es una media de regímenes muertos." },
];

export function Lab({ data }: { data: State }) {
  const [tab, setTab] = useState<"estrategias" | "experimentos" | "modelos" | "riesgo" | "biblioteca">("estrategias");
  const tabs = [
    { id: "estrategias" as const, label: "Estrategias y backtest", icon: FlaskConical },
    { id: "experimentos" as const, label: "Diario de experimentos", icon: BookOpen },
    { id: "modelos" as const, label: "Modelos ML / IA", icon: BrainCircuit },
    { id: "riesgo" as const, label: "Riesgo y tamaño", icon: Scale },
    { id: "biblioteca" as const, label: "Biblioteca", icon: BookOpen },
  ];
  return (
    <div>
      <p className="mono text-xs uppercase tracking-widest text-[var(--dim)]">Laboratorio quant</p>
      <h2 className="mt-1 text-3xl font-extrabold leading-tight">Investigar sin autoengañarse</h2>
      <p className="mt-1 max-w-3xl text-sm text-[var(--dim)]">
        Reglas explícitas en lugar de corazonadas, liquidez como decisión de asignación y
        backtests que deben sobrevivir fuera de muestra. Todo lo que guardes aquí es tu
        diario de investigación: empieza vacío y crece con tus experimentos.
      </p>
      <div className="mt-4 flex flex-wrap gap-1 pb-1" role="tablist" aria-label="Secciones del laboratorio">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold ${tab === t.id ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--surface2)] text-[var(--dim)]"}`}
          >
            <t.icon size={15} /> {t.label}
          </button>
        ))}
      </div>
      <div className="mt-6">
        {tab === "estrategias" && <Strategies data={data} />}
        {tab === "experimentos" && <Experiments data={data} />}
        {tab === "modelos" && <Models data={data} />}
        {tab === "riesgo" && <Risk data={data} />}
        {tab === "biblioteca" && <Library data={data} />}
      </div>
    </div>
  );
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ["state"] });
}

/* ---------------- Estrategias y backtest ---------------- */

function Strategies({ data }: { data: State }) {
  const invalidate = useInvalidate();
  const [notice, setNotice] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [rule, setRule] = useState("trend");
  const [tickersText, setTickersText] = useState("SPY, QQQ, FEZ, EEM, GLD, TLT");
  const [lookback, setLookback] = useState(40);
  const [topN, setTopN] = useState(3);
  const [rebalance, setRebalance] = useState(4);
  const [costBps, setCostBps] = useState(10);
  const [cash, setCash] = useState("BIL");
  const [targetVol, setTargetVol] = useState(10);
  const [hypothesis, setHypothesis] = useState("");
  const [status, setStatus] = useState("idea");
  const [result, setResult] = useState<BacktestResult | null>(null);
  const [resultName, setResultName] = useState("");

  const params = () => ({
    name: name.trim() || "Estrategia sin nombre",
    rule: rule as "trend" | "momentum" | "mean_reversion" | "vol_target" | "risk_parity",
    tickers: tickersText.split(/[,\s]+/).map((t) => t.trim().toUpperCase()).filter(Boolean).slice(0, 16),
    lookbackWeeks: lookback,
    topN,
    rebalanceWeeks: rebalance,
    costBps,
    cashSymbol: cash.trim().toUpperCase() || "BIL",
    targetVolPct: targetVol,
    hypothesis,
    status: status as "idea" | "en_prueba" | "validada" | "descartada" | "en_seguimiento",
  });

  const save = useMutation({
    mutationFn: () => api.saveStrategy({ id: editingId, ...params() }),
    onSuccess: (r) => { setEditingId(r.id); setNotice("Estrategia guardada en el laboratorio."); },
    onError: (e) => setNotice(`No se ha podido guardar: ${e.message}`),
    onSettled: invalidate,
  });
  const run = useMutation({
    mutationFn: (saveRun: boolean) =>
      api.runBacktest({ strategyId: editingId, save: saveRun, ...params() }),
    onSuccess: (r, saveRun) => {
      setResult(r);
      setResultName(params().name);
      setNotice(saveRun ? "Backtest ejecutado y guardado." : "Backtest ejecutado (sin guardar).");
    },
    onError: (e) => setNotice(`El backtest ha fallado: ${e.message}`),
    onSettled: invalidate,
  });
  const del = useMutation({
    mutationFn: (id: number) => api.deleteStrategy({ id }),
    onError: (e) => setNotice(`No se ha podido eliminar: ${e.message}`),
    onSettled: invalidate,
  });
  const delRun = useMutation({
    mutationFn: (id: number) => api.deleteRun({ id }),
    onError: (e) => setNotice(`No se ha podido eliminar: ${e.message}`),
    onSettled: invalidate,
  });

  const load = (s: Strategy) => {
    setEditingId(s.id); setName(s.name); setRule(s.rule);
    setTickersText(s.tickers.join(", ")); setLookback(s.lookbackWeeks);
    setTopN(s.topN); setRebalance(s.rebalanceWeeks); setCostBps(s.costBps);
    setCash(s.cashSymbol); setTargetVol(s.targetVolPct);
    setHypothesis(s.hypothesis); setStatus(s.status);
    setNotice(`Editando «${s.name}».`);
  };
  const loadTemplate = (t: (typeof TEMPLATES)[number]) => {
    setEditingId(null); setName(t.name); setRule(t.rule);
    setTickersText(t.tickers.join(", ")); setLookback(t.lookback);
    setTopN(t.topN); setRebalance(t.rebalance); setHypothesis(t.hypothesis);
    setStatus("idea");
    setNotice("Plantilla cargada como punto de partida: ajústala y guárdala como tuya.");
  };

  const m = result?.metrics as Metrics | undefined;
  const bench = m?.benchmark as Metrics | undefined;
  const oos = m?.outOfSample as Metrics | undefined;
  const ins = m?.inSample as Metrics | undefined;

  return (
    <div className="space-y-8">
      <section aria-label="Plantillas de partida">
        <h3 className="text-lg font-bold">Puntos de partida</h3>
        <p className="mt-1 text-sm text-[var(--dim)]">
          Plantillas de reglas clásicas para empezar a experimentar. No son recomendaciones:
          son hipótesis con forma de código que debes validar o descartar.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {TEMPLATES.map((t) => (
            <button key={t.name} type="button" onClick={() => loadTemplate(t)}
              className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm font-medium hover:border-[var(--accent)]">
              {t.name}
            </button>
          ))}
        </div>
      </section>

      <section aria-label="Editor de estrategia" className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
        <h3 className="text-lg font-bold">{editingId ? "Editar estrategia" : "Nueva estrategia"}</h3>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className="sm:col-span-2">
            <label htmlFor="st-name">Nombre</label>
            <input id="st-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Tendencia global con liquidez" />
          </div>
          <div>
            <label htmlFor="st-status">Estado</label>
            <select id="st-status" value={status} onChange={(e) => setStatus(e.target.value)}>
              {["idea", "en_prueba", "validada", "en_seguimiento", "descartada"].map((s) => (
                <option key={s} value={s}>{STATUS_LABELS[s]}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="st-rule">Regla</label>
            <select id="st-rule" value={rule} onChange={(e) => setRule(e.target.value)}>
              {Object.entries(RULE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="st-tickers">Universo (tickers separados por comas, máx. 16)</label>
            <input id="st-tickers" value={tickersText} onChange={(e) => setTickersText(e.target.value)} className="mono" />
          </div>
          <div>
            <label htmlFor="st-lookback">Ventana de señal (semanas)</label>
            <input type="number" id="st-lookback" value={lookback} onChange={(e) => setLookback(Number(e.target.value))} />
          </div>
          <div>
            <label htmlFor="st-topn">Nº máximo de posiciones (momentum/reversión)</label>
            <input type="number" id="st-topn" value={topN} onChange={(e) => setTopN(Number(e.target.value))} />
          </div>
          <div>
            <label htmlFor="st-rebal">Rebalanceo cada (semanas)</label>
            <input type="number" id="st-rebal" value={rebalance} onChange={(e) => setRebalance(Number(e.target.value))} />
          </div>
          <div>
            <label htmlFor="st-cost">Coste por rotación (puntos básicos)</label>
            <input type="number" id="st-cost" value={costBps} onChange={(e) => setCostBps(Number(e.target.value))} />
          </div>
          <div>
            <label htmlFor="st-cash">Activo de liquidez</label>
            <input id="st-cash" value={cash} onChange={(e) => setCash(e.target.value.toUpperCase())} className="mono" />
          </div>
          <div>
            <label htmlFor="st-vol">Volatilidad objetivo % (regla vol. objetivo)</label>
            <input type="number" id="st-vol" value={targetVol} onChange={(e) => setTargetVol(Number(e.target.value))} />
          </div>
          <div className="sm:col-span-2 lg:col-span-3">
            <label htmlFor="st-hyp">Hipótesis: qué mecanismo debería hacerla funcionar y cuándo debería fallar</label>
            <textarea id="st-hyp" rows={3} value={hypothesis} onChange={(e) => setHypothesis(e.target.value)} />
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={() => run.mutate(false)} disabled={run.isPending}
            className="inline-flex items-center gap-2 rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-50">
            <Play size={16} /> {run.isPending ? "Ejecutando backtest…" : "Ejecutar backtest"}
          </button>
          <button type="button" onClick={() => run.mutate(true)} disabled={run.isPending}
            className="inline-flex items-center gap-2 rounded-full border border-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent)] disabled:opacity-50">
            <Save size={16} /> Ejecutar y guardar
          </button>
          <button type="button" onClick={() => {
            if (!name.trim()) { setNotice("Pon un nombre a la estrategia antes de guardarla."); return; }
            save.mutate();
          }} disabled={save.isPending}
            className="inline-flex items-center gap-2 rounded-full bg-[var(--surface2)] px-4 py-2 text-sm font-semibold disabled:opacity-50">
            <Save size={16} /> Guardar estrategia
          </button>
          {editingId && (
            <button type="button" onClick={() => { setEditingId(null); setName(""); setHypothesis(""); }}
              className="rounded-full px-3 py-2 text-sm font-medium text-[var(--dim)]">
              Nueva en blanco
            </button>
          )}
        </div>
        {notice && <p role="status" className="mt-3 text-sm text-[var(--amber)]">{notice}</p>}
        <p className="mt-3 text-xs leading-relaxed text-[var(--dim)]">
          Cómo leerlo: backtest semanal sobre cierres del proveedor (sin asumir ajuste por
          dividendos), señal calculada con datos hasta cada viernes y aplicada a la semana
          siguiente, costes sobre la rotación en cada rebalanceo y resto en el activo de
          liquidez. La división temporal 60/40 separa el periodo inicial del tramo final
          «fuera de muestra» de la regla tal cual está escrita — si has elegido los
          parámetros mirando todo el histórico, ese tramo ya no es virgen: regístralo en el
          diario de experimentos. Rentabilidad pasada simulada no garantiza nada.
        </p>
      </section>

      {result && m && (
        <section aria-label="Resultado del backtest" className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
          <h3 className="text-lg font-bold">Backtest · {resultName}</h3>
          <p className="mono mt-1 text-xs text-[var(--dim)]">
            {fmtDate(String(m.startDate ?? ""))} → {fmtDate(String(m.endDate ?? ""))} · {String(m.weeks)} semanas ·
            división fuera de muestra desde {fmtDate(String(m.splitDate ?? ""))} ·
            rotación media por rebalanceo {fmtNum(num(m, "avgTurnoverPct"), 0)} %
          </p>
          {result.warnings.map((w) => (
            <p key={w} className="mt-1 text-sm text-[var(--amber)]">{w}</p>
          ))}
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-[var(--dim)]">
                <tr>
                  <th className="py-1 pr-2 font-semibold">Métrica</th>
                  <th className="py-1 pr-2 text-right font-semibold">Estrategia</th>
                  <th className="py-1 pr-2 text-right font-semibold">S&P 500 (SPY)</th>
                  <th className="hidden py-1 pr-2 text-right font-semibold sm:table-cell">Tramo inicial 60 %</th>
                  <th className="py-1 text-right font-semibold">Tramo final 40 %</th>
                </tr>
              </thead>
              <tbody className="mono">
                {[
                  ["Rentabilidad anualizada (CAGR)", "cagrPct", "%"],
                  ["Volatilidad anualizada", "volPct", "%"],
                  ["Sharpe (CAGR/vol.)", "sharpe", ""],
                  ["Sortino", "sortino", ""],
                  ["Caída máxima", "maxDrawdownPct", "%"],
                  ["Calmar", "calmar", ""],
                  ["Semanas positivas", "hitRatePct", "%"],
                  ["Peor semana", "worstWeekPct", "%"],
                ].map(([label = "", key = "", unit = ""]) => (
                  <tr key={key} className="border-t border-[var(--border)]">
                    <td className="py-1.5 pr-2 font-sans">{label}</td>
                    <td className="py-1.5 pr-2 text-right font-bold">{fmtNum(num(m, key))}{unit}</td>
                    <td className="py-1.5 pr-2 text-right text-[var(--dim)]">{fmtNum(num(bench, key))}{unit}</td>
                    <td className="hidden py-1.5 pr-2 text-right sm:table-cell">{fmtNum(num(ins, key))}{unit}</td>
                    <td className="py-1.5 text-right font-semibold">{fmtNum(num(oos, key))}{unit}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-4 h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={result.curve as Record<string, unknown>[]} margin={{ top: 6, right: 10, bottom: 4, left: 0 }}>
                <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: "var(--dim)" }} tickFormatter={(d: string) => fmtDate(d)} minTickGap={70} />
                <YAxis tick={{ fontSize: 11, fill: "var(--dim)" }} domain={["auto", "auto"]} width={48} />
                <Tooltip
                  contentStyle={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, fontSize: 12 }}
                  labelFormatter={(d) => fmtDate(String(d))}
                  formatter={(v: unknown, name: string) => [fmtNum(Number(v)), name]}
                />
                <Line type="monotone" dataKey="equity" name="Estrategia (base 100)" stroke="var(--accent)" strokeWidth={2.2} dot={false} />
                <Line type="monotone" dataKey="benchmark" name="SPY (base 100)" stroke="var(--dim)" strokeWidth={1.5} strokeDasharray="5 4" dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-2 h-32">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={result.curve as Record<string, unknown>[]} margin={{ top: 6, right: 10, bottom: 4, left: 0 }}>
                <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: "var(--dim)" }} tickFormatter={(d: string) => fmtDate(d)} minTickGap={70} />
                <YAxis tick={{ fontSize: 11, fill: "var(--dim)" }} width={48} tickFormatter={(v: number) => `${v} %`} />
                <Tooltip
                  contentStyle={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, fontSize: 12 }}
                  labelFormatter={(d) => fmtDate(String(d))}
                  formatter={(v: unknown) => [`${fmtNum(Number(v))} %`, "Drawdown"]}
                />
                <ReferenceLine y={0} stroke="var(--dim)" />
                <Area type="monotone" dataKey="drawdown" name="Drawdown %" stroke="var(--coral)" fill="var(--coral)" fillOpacity={0.25} strokeWidth={1.5} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          <h4 className="mt-4 font-semibold">Pesos que dictaría la regla hoy</h4>
          <p className="text-xs text-[var(--dim)]">
            Salida mecánica de la regla con el último cierre semanal; no es una recomendación
            de cartera.
          </p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {(result.weights as { symbol: string; weightPct: number }[]).map((w) => (
              <li key={w.symbol} className={`mono rounded-full px-3 py-1 text-sm ${w.weightPct > 0 ? "bg-[var(--accent)] font-bold text-[var(--on-accent)]" : "bg-[var(--surface2)] text-[var(--dim)]"}`}>
                {w.symbol} {fmtNum(w.weightPct, 1)} %
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-label="Estrategias guardadas">
        <h3 className="text-lg font-bold">Estrategias guardadas ({data.strategies.length})</h3>
        {!data.strategies.length && (
          <p className="mt-2 text-sm text-[var(--dim)]">
            Todavía no has guardado ninguna. Carga una plantilla, ajústala a tu hipótesis y
            guárdala: quedará aquí con su estado de validación.
          </p>
        )}
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          {data.strategies.map((s) => (
            <article key={s.id} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
              <div className="flex items-start justify-between gap-2">
                <h4 className="font-bold">{s.name}</h4>
                <span className="shrink-0 rounded-full bg-[var(--surface2)] px-2 py-0.5 text-xs font-semibold">
                  {STATUS_LABELS[s.status] ?? s.status}
                </span>
              </div>
              <p className="mono mt-1 text-xs text-[var(--dim)]">
                {RULE_LABELS[s.rule] ?? s.rule} · ventana {s.lookbackWeeks}s · rebalanceo {s.rebalanceWeeks}s ·
                coste {s.costBps} pb · liquidez {s.cashSymbol}
              </p>
              <p className="mono mt-1 text-xs">{s.tickers.join(" · ")}</p>
              {s.hypothesis && <p className="mt-2 text-sm text-[var(--dim)]">{s.hypothesis}</p>}
              <div className="mt-3 flex gap-2">
                <button type="button" onClick={() => load(s)} className="rounded-full bg-[var(--surface2)] px-3 py-1.5 text-sm font-semibold">
                  Cargar en el editor
                </button>
                <button type="button" aria-label={`Eliminar estrategia ${s.name}`} onClick={() => del.mutate(s.id)}
                  className="rounded-full p-2 text-[var(--dim)] hover:text-[var(--coral)]">
                  <Trash2 size={16} />
                </button>
              </div>
            </article>
          ))}
        </div>
      </section>

      {!!data.runs.length && (
        <section aria-label="Backtests guardados">
          <h3 className="text-lg font-bold">Backtests guardados ({data.runs.length})</h3>
          <div className="mt-3 space-y-2">
            {data.runs.map((r) => {
              const rm = r.metrics as Metrics;
              const ro = rm.outOfSample as Metrics | undefined;
              return (
                <article key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3">
                  <div>
                    <h4 className="font-semibold">{r.name}</h4>
                    <p className="mono text-xs text-[var(--dim)]">
                      {fmtDate(String(rm.startDate ?? ""))} → {fmtDate(String(rm.endDate ?? ""))} ·
                      CAGR {fmtPct(num(rm, "cagrPct"))} · Sharpe {fmtNum(num(rm, "sharpe"))} ·
                      caída máx. {fmtPct(num(rm, "maxDrawdownPct"))} ·
                      tramo final CAGR {fmtPct(num(ro, "cagrPct"))}
                    </p>
                  </div>
                  <button type="button" aria-label={`Eliminar backtest ${r.name}`} onClick={() => delRun.mutate(r.id)}
                    className="rounded-full p-2 text-[var(--dim)] hover:text-[var(--coral)]">
                    <Trash2 size={16} />
                  </button>
                </article>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}

/* ---------------- Experimentos ---------------- */

function Experiments({ data }: { data: State }) {
  const invalidate = useInvalidate();
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState<Experiment | null>(null);
  const [form, setForm] = useState({
    title: "", hypothesis: "", mechanism: "", dataNeeded: "",
    status: "idea", resultNotes: "", decision: "", sourceUrl: "",
  });
  const [validation, setValidation] = useState<Record<string, boolean>>({});
  const [theme, setTheme] = useState("");
  const [critique, setCritique] = useState<ApiResponse<typeof api, "critiqueExperiment"> | null>(null);
  const [query, setQuery] = useState("");
  const [searchResults, setSearchResults] = useState<ApiResponse<typeof api, "searchResearch">["results"]>([]);

  const save = useMutation({
    mutationFn: () => api.saveExperiment({
      id: editing?.id ?? null,
      title: form.title,
      hypothesis: form.hypothesis,
      mechanism: form.mechanism,
      dataNeeded: form.dataNeeded,
      validation,
      status: form.status as "idea" | "en_curso" | "en_validacion" | "concluido" | "descartado",
      resultNotes: form.resultNotes,
      decision: form.decision,
      sourceUrl: form.sourceUrl,
    }),
    onSuccess: () => { setNotice("Experimento guardado en el diario."); setEditing(null); },
    onError: (e) => setNotice(`No se ha podido guardar: ${e.message}`),
    onSettled: invalidate,
  });
  const del = useMutation({
    mutationFn: (id: number) => api.deleteExperiment({ id }),
    onError: (e) => setNotice(`No se ha podido eliminar: ${e.message}`),
    onSettled: invalidate,
  });
  const generate = useMutation({
    mutationFn: () => api.generateHypothesis({ theme: theme.trim() }),
    onSuccess: (r) => {
      setEditing(null);
      setForm({
        title: r.title, hypothesis: r.hypothesis, mechanism: r.mechanism,
        dataNeeded: r.dataNeeded, status: "idea",
        resultNotes: `Plan de validación sugerido: ${r.validationPlan}\n\nTrampas a vigilar: ${r.pitfalls}`,
        decision: "", sourceUrl: "",
      });
      setValidation({});
      setNotice("Hipótesis generada por IA y cargada en el formulario: revísala, hazla tuya y guárdala solo si te convence.");
    },
    onError: (e) => setNotice(`La IA no ha podido generar la hipótesis: ${e.message}`),
  });
  const criticize = useMutation({
    mutationFn: () => api.critiqueExperiment({
      title: form.title, hypothesis: form.hypothesis,
      mechanism: form.mechanism, dataNeeded: form.dataNeeded,
    }),
    onSuccess: (r) => setCritique(r),
    onError: (e) => setNotice(`La crítica ha fallado: ${e.message}`),
  });
  const search = useMutation({
    mutationFn: () => api.searchResearch({ query: query.trim() }),
    onSuccess: (r) => setSearchResults(r.results),
    onError: (e) => setNotice(`La búsqueda ha fallado: ${e.message}`),
  });

  const load = (e: Experiment) => {
    setEditing(e);
    setForm({
      title: e.title, hypothesis: e.hypothesis, mechanism: e.mechanism,
      dataNeeded: e.dataNeeded, status: e.status, resultNotes: e.resultNotes,
      decision: e.decision, sourceUrl: e.sourceUrl,
    });
    setValidation(e.validation);
    setCritique(null);
  };
  const checked = VALIDATION_ITEMS.filter((v) => validation[v.key]).length;

  return (
    <div className="space-y-8">
      <section aria-label="Generador de hipótesis con IA" className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
        <h3 className="flex items-center gap-2 text-lg font-bold"><Sparkles size={18} /> Hipótesis con IA, juicio tuyo</h3>
        <p className="mt-1 text-sm text-[var(--dim)]">
          Describe un tema y la IA propone una hipótesis falsable con mecanismo, datos y plan
          de validación. Se carga en el formulario de abajo sin guardar: tú decides si merece
          entrar en el diario.
        </p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input
            aria-label="Tema para la hipótesis"
            placeholder="Ej.: momentum condicionado al régimen de inflación"
            value={theme}
            onChange={(e) => setTheme(e.target.value)}
          />
          <button type="button" disabled={generate.isPending}
            onClick={() => {
              if (theme.trim().length < 3) { setNotice("Describe el tema con unas palabras antes de generar."); return; }
              generate.mutate();
            }}
            className="shrink-0 rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-50">
            {generate.isPending ? "Pensando…" : "Generar hipótesis"}
          </button>
        </div>
      </section>

      <section aria-label="Editor de experimento" className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
        <h3 className="text-lg font-bold">{editing ? `Editar: ${editing.title}` : "Nuevo experimento"}</h3>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label htmlFor="ex-title">Título</label>
            <input id="ex-title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </div>
          <div>
            <label htmlFor="ex-hyp">Hipótesis falsable</label>
            <textarea id="ex-hyp" rows={3} value={form.hypothesis} onChange={(e) => setForm({ ...form, hypothesis: e.target.value })} />
          </div>
          <div>
            <label htmlFor="ex-mech">Mecanismo económico</label>
            <textarea id="ex-mech" rows={3} value={form.mechanism} onChange={(e) => setForm({ ...form, mechanism: e.target.value })} />
          </div>
          <div>
            <label htmlFor="ex-data">Datos necesarios</label>
            <textarea id="ex-data" rows={2} value={form.dataNeeded} onChange={(e) => setForm({ ...form, dataNeeded: e.target.value })} />
          </div>
          <div>
            <label htmlFor="ex-status">Estado</label>
            <select id="ex-status" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              {["idea", "en_curso", "en_validacion", "concluido", "descartado"].map((s) => (
                <option key={s} value={s}>{STATUS_LABELS[s]}</option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="ex-results">Resultados y notas (incluye cuántas variantes probaste)</label>
            <textarea id="ex-results" rows={3} value={form.resultNotes} onChange={(e) => setForm({ ...form, resultNotes: e.target.value })} />
          </div>
          <div>
            <label htmlFor="ex-decision">Decisión</label>
            <input id="ex-decision" value={form.decision} onChange={(e) => setForm({ ...form, decision: e.target.value })} />
          </div>
          <div>
            <label htmlFor="ex-source">Fuente (URL, opcional)</label>
            <input id="ex-source" value={form.sourceUrl} onChange={(e) => setForm({ ...form, sourceUrl: e.target.value })} placeholder="https://…" />
          </div>
        </div>

        <fieldset className="mt-4">
          <legend className="text-sm font-bold">
            Checklist de validación · {checked}/{VALIDATION_ITEMS.length}
          </legend>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {VALIDATION_ITEMS.map((v) => (
              <label key={v.key} className="!mb-0 flex cursor-pointer items-start gap-2 rounded-lg bg-[var(--surface2)] p-2.5 text-sm !font-normal text-[var(--text)]">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 shrink-0"
                  checked={!!validation[v.key]}
                  onChange={(e) => setValidation({ ...validation, [v.key]: e.target.checked })}
                />
                <span>
                  <span className="font-semibold">{v.label}</span>
                  <span className="block text-xs text-[var(--dim)]">{v.hint}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" disabled={save.isPending}
            onClick={() => {
              if (!form.title.trim()) { setNotice("Pon un título al experimento antes de guardarlo."); return; }
              save.mutate();
            }}
            className="inline-flex items-center gap-2 rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-50">
            <Save size={16} /> Guardar en el diario
          </button>
          <button type="button" disabled={criticize.isPending}
            onClick={() => {
              if (!form.hypothesis.trim()) { setNotice("Escribe primero la hipótesis para poder criticarla."); return; }
              criticize.mutate();
            }}
            className="inline-flex items-center gap-2 rounded-full border border-[var(--amber)] px-4 py-2 text-sm font-semibold text-[var(--amber)] disabled:opacity-50">
            <BrainCircuit size={16} /> {criticize.isPending ? "Revisando…" : "Crítica escéptica con IA"}
          </button>
          {editing && (
            <button type="button" onClick={() => {
              setEditing(null);
              setForm({ title: "", hypothesis: "", mechanism: "", dataNeeded: "", status: "idea", resultNotes: "", decision: "", sourceUrl: "" });
              setValidation({});
            }} className="rounded-full px-3 py-2 text-sm font-medium text-[var(--dim)]">
              Nuevo en blanco
            </button>
          )}
        </div>
        {notice && <p role="status" className="mt-3 text-sm text-[var(--amber)]">{notice}</p>}
        {critique && (
          <div className="mt-4 space-y-2 rounded-lg bg-[var(--surface2)] p-4 text-sm">
            <h4 className="font-bold">Revisión escéptica (IA)</h4>
            <p><strong>Puntos fuertes:</strong> {critique.strengths}</p>
            <p><strong>Fugas de información:</strong> {critique.leaks}</p>
            <p><strong>Sobreajuste:</strong> {critique.overfitting}</p>
            <p><strong>Mejoras:</strong> {critique.improvements}</p>
            <p><strong>Veredicto:</strong> {critique.verdict}</p>
          </div>
        )}
      </section>

      <section aria-label="Buscar investigación">
        <h3 className="text-lg font-bold">Buscar investigación</h3>
        <p className="mt-1 text-sm text-[var(--dim)]">
          Papers y artículos sobre tu hipótesis, con su fuente. Guarda el enlace que te sirva
          en el campo «Fuente» del experimento.
        </p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input aria-label="Consulta de investigación" placeholder="Ej.: purged cross-validation finance López de Prado"
            value={query} onChange={(e) => setQuery(e.target.value)} />
          <button type="button" disabled={search.isPending}
            onClick={() => {
              if (query.trim().length < 3) { setNotice("Escribe qué quieres buscar."); return; }
              search.mutate();
            }}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-full bg-[var(--surface2)] px-4 py-2 text-sm font-semibold disabled:opacity-50">
            <Search size={16} /> {search.isPending ? "Buscando…" : "Buscar"}
          </button>
        </div>
        <ul className="mt-3 space-y-2">
          {searchResults.map((r, i) => (
            <li key={`${r.url}-${i}`} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3">
              {r.url ? (
                <a href={r.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-[var(--accent)] underline-offset-2 hover:underline">
                  {r.title}
                </a>
              ) : <span className="font-semibold">{r.title}</span>}
              <span className="block text-xs text-[var(--dim)]">{r.source ?? ""}</span>
              {r.snippet && <p className="mt-1 line-clamp-3 text-sm text-[var(--dim)]">{r.snippet}</p>}
            </li>
          ))}
        </ul>
      </section>

      <section aria-label="Diario de experimentos">
        <h3 className="text-lg font-bold">Diario ({data.experiments.length})</h3>
        {!data.experiments.length && (
          <p className="mt-2 text-sm text-[var(--dim)]">
            El diario está vacío. Tu primer experimento puede nacer de una plantilla de
            estrategia, de una idea del Macro Monitor o del generador de hipótesis.
          </p>
        )}
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          {data.experiments.map((e) => {
            const done = VALIDATION_ITEMS.filter((v) => e.validation[v.key]).length;
            return (
              <article key={e.id} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
                <div className="flex items-start justify-between gap-2">
                  <h4 className="font-bold">{e.title}</h4>
                  <span className="shrink-0 rounded-full bg-[var(--surface2)] px-2 py-0.5 text-xs font-semibold">
                    {STATUS_LABELS[e.status] ?? e.status}
                  </span>
                </div>
                {e.hypothesis && <p className="mt-2 line-clamp-3 text-sm text-[var(--dim)]">{e.hypothesis}</p>}
                <div className="mt-3">
                  <div className="flex justify-between text-xs text-[var(--dim)]">
                    <span>Validación</span><span className="mono">{done}/{VALIDATION_ITEMS.length}</span>
                  </div>
                  <div className="mt-1 h-1.5 rounded-full bg-[var(--surface2)]">
                    <div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${(done / VALIDATION_ITEMS.length) * 100}%` }} />
                  </div>
                </div>
                {e.decision && <p className="mt-2 text-sm"><strong>Decisión:</strong> {e.decision}</p>}
                {e.sourceUrl && (
                  <a href={e.sourceUrl} target="_blank" rel="noopener noreferrer" className="mt-1 block truncate text-sm text-[var(--accent)] underline-offset-2 hover:underline">
                    {e.sourceUrl}
                  </a>
                )}
                <div className="mt-3 flex gap-2">
                  <button type="button" onClick={() => load(e)} className="rounded-full bg-[var(--surface2)] px-3 py-1.5 text-sm font-semibold">
                    Abrir
                  </button>
                  <button type="button" aria-label={`Eliminar experimento ${e.title}`} onClick={() => del.mutate(e.id)}
                    className="rounded-full p-2 text-[var(--dim)] hover:text-[var(--coral)]">
                    <Trash2 size={16} />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}

/* ---------------- Modelos ML / IA ---------------- */

const MODEL_TEMPLATES: { name: string; family: string; target: string; features: string; validation: string }[] = [
  {
    name: "HMM de regímenes en dos etapas",
    family: "HMM (modelo oculto de Markov)",
    target: "Probabilidades filtradas de régimen macro y persistencia a 1/3/6 meses",
    features: "Nivel y momentum de 6 meses de compuestos de crecimiento e inflación; etapa 1 magnitud (anormal/típico), etapa 2 dirección (4 estados típicos)",
    validation: "Walk-forward point-in-time; K elegido por verosimilitud fuera de muestra e interpretabilidad, nunca por retornos; Brier frente a persistencia",
  },
  {
    name: "Random forest de drivers macro-mercado",
    family: "Random forest",
    target: "Retorno semanal de un activo frente a innovaciones de drivers",
    features: "Cambios (no niveles) de breakevens, cobre, dólar, tipos reales, petróleo; excluir VIX y crédito contemporáneos por sobrecontrol",
    validation: "Validación cruzada purgada con embargo; importancia por permutación fuera de muestra; contraste con regresión lineal y Shapley",
  },
  {
    name: "Gradient boosting de ranking factorial",
    family: "Gradient boosting",
    target: "Ranking transversal de factores/activos a 4-13 semanas",
    features: "Momentum, volatilidad, drawdown, fuerza relativa, amplitud, spreads de factores",
    validation: "Purged K-fold con embargo; IC fuera de muestra; costes de rotación; registro de pruebas múltiples",
  },
  {
    name: "Análogos históricos (k vecinos)",
    family: "k-NN en espacio de estados",
    target: "Distribución condicional de retornos tras meses parecidos al actual",
    features: "Crecimiento, inflación, momentum y política estandarizados de forma creciente (point-in-time)",
    validation: "Walk-forward desde 2005; IC y tasa de acierto frente a incondicional; excluir los últimos 12 meses de los vecinos",
  },
];

function Models({ data }: { data: State }) {
  const invalidate = useInvalidate();
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState<Model | null>(null);
  const [form, setForm] = useState({ name: "", family: "", target: "", features: "", validation: "", status: "idea", notes: "" });

  const save = useMutation({
    mutationFn: () => api.saveModel({
      id: editing?.id ?? null, ...form,
      status: form.status as "idea" | "prototipo" | "en_validacion" | "en_seguimiento" | "retirado",
    }),
    onSuccess: () => { setNotice("Ficha de modelo guardada."); setEditing(null); },
    onError: (e) => setNotice(`No se ha podido guardar: ${e.message}`),
    onSettled: invalidate,
  });
  const del = useMutation({
    mutationFn: (id: number) => api.deleteModel({ id }),
    onError: (e) => setNotice(`No se ha podido eliminar: ${e.message}`),
    onSettled: invalidate,
  });

  return (
    <div className="space-y-8">
      <section aria-label="Qué papel juega el ML aquí">
        <h3 className="text-lg font-bold">ML con correa corta</h3>
        <div className="mt-2 grid gap-3 md:grid-cols-3">
          {[
            ["Describir, antes que predecir", "El uso más sólido en la metodología de referencia es clasificar el entorno (regímenes HMM) y medir qué ha significado históricamente. La predicción direccional semanal apenas sobrevive fuera de muestra."],
            ["Features sin fuga", "Innovaciones (cambios), no niveles; datos point-in-time con retardos de publicación; nada de condicionar en consecuencias contemporáneas del propio retorno."],
            ["Validación purgada", "Walk-forward, validación cruzada purgada con embargo, block bootstrap para solapamiento y registro de cuántas variantes se probaron. Fuera de muestra o no cuenta."],
          ].map(([title, body]) => (
            <article key={title} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
              <h4 className="font-bold">{title}</h4>
              <p className="mt-1 text-sm text-[var(--dim)]">{body}</p>
            </article>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {MODEL_TEMPLATES.map((t) => (
            <button key={t.name} type="button"
              onClick={() => {
                setEditing(null);
                setForm({ ...t, status: "idea", notes: "" });
                setNotice("Plantilla de modelo cargada: ajústala y guárdala como tuya.");
              }}
              className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm font-medium hover:border-[var(--accent)]">
              {t.name}
            </button>
          ))}
        </div>
      </section>

      <section aria-label="Editor de modelo" className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
        <h3 className="text-lg font-bold">{editing ? `Editar: ${editing.name}` : "Nueva ficha de modelo"}</h3>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="mo-name">Nombre</label>
            <input id="mo-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div>
            <label htmlFor="mo-family">Familia</label>
            <input id="mo-family" value={form.family} onChange={(e) => setForm({ ...form, family: e.target.value })} placeholder="HMM, random forest, ridge…" />
          </div>
          <div>
            <label htmlFor="mo-target">Objetivo (qué estima)</label>
            <textarea id="mo-target" rows={2} value={form.target} onChange={(e) => setForm({ ...form, target: e.target.value })} />
          </div>
          <div>
            <label htmlFor="mo-features">Features</label>
            <textarea id="mo-features" rows={2} value={form.features} onChange={(e) => setForm({ ...form, features: e.target.value })} />
          </div>
          <div>
            <label htmlFor="mo-validation">Validación</label>
            <textarea id="mo-validation" rows={2} value={form.validation} onChange={(e) => setForm({ ...form, validation: e.target.value })} />
          </div>
          <div>
            <label htmlFor="mo-status">Estado</label>
            <select id="mo-status" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              {["idea", "prototipo", "en_validacion", "en_seguimiento", "retirado"].map((s) => (
                <option key={s} value={s}>{STATUS_LABELS[s]}</option>
              ))}
            </select>
            <label htmlFor="mo-notes" className="mt-3">Notas</label>
            <textarea id="mo-notes" rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" disabled={save.isPending}
            onClick={() => {
              if (!form.name.trim() || !form.family.trim()) { setNotice("Pon nombre y familia al modelo antes de guardarlo."); return; }
              save.mutate();
            }}
            className="inline-flex items-center gap-2 rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-50">
            <Plus size={16} /> Guardar ficha
          </button>
          {editing && (
            <button type="button" onClick={() => {
              setEditing(null);
              setForm({ name: "", family: "", target: "", features: "", validation: "", status: "idea", notes: "" });
            }} className="rounded-full px-3 py-2 text-sm font-medium text-[var(--dim)]">
              Nueva en blanco
            </button>
          )}
        </div>
        {notice && <p role="status" className="mt-3 text-sm text-[var(--amber)]">{notice}</p>}
      </section>

      <section aria-label="Registro de modelos">
        <h3 className="text-lg font-bold">Registro ({data.models.length})</h3>
        {!data.models.length && (
          <p className="mt-2 text-sm text-[var(--dim)]">
            Sin modelos registrados todavía. Las plantillas de arriba recogen los enfoques de
            la metodología de referencia para que los adaptes.
          </p>
        )}
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          {data.models.map((m) => (
            <article key={m.id} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
              <div className="flex items-start justify-between gap-2">
                <h4 className="font-bold">{m.name}</h4>
                <span className="shrink-0 rounded-full bg-[var(--surface2)] px-2 py-0.5 text-xs font-semibold">
                  {STATUS_LABELS[m.status] ?? m.status}
                </span>
              </div>
              <p className="mono mt-1 text-xs text-[var(--dim)]">{m.family}</p>
              {m.target && <p className="mt-2 text-sm"><strong>Objetivo:</strong> {m.target}</p>}
              {m.features && <p className="mt-1 text-sm text-[var(--dim)]"><strong className="text-[var(--text)]">Features:</strong> {m.features}</p>}
              {m.validation && <p className="mt-1 text-sm text-[var(--dim)]"><strong className="text-[var(--text)]">Validación:</strong> {m.validation}</p>}
              {m.notes && <p className="mt-1 text-sm text-[var(--dim)]">{m.notes}</p>}
              <div className="mt-3 flex gap-2">
                <button type="button" onClick={() => {
                  setEditing(m);
                  setForm({ name: m.name, family: m.family, target: m.target, features: m.features, validation: m.validation, status: m.status, notes: m.notes });
                }} className="rounded-full bg-[var(--surface2)] px-3 py-1.5 text-sm font-semibold">
                  Abrir
                </button>
                <button type="button" aria-label={`Eliminar modelo ${m.name}`} onClick={() => del.mutate(m.id)}
                  className="rounded-full p-2 text-[var(--dim)] hover:text-[var(--coral)]">
                  <Trash2 size={16} />
                </button>
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}

/* ---------------- Riesgo ---------------- */

const SHOCK_GROUPS = ["Índices", "Factores", "Sectores", "Macro y defensivos"];

function Risk({ data }: { data: State }) {
  const invalidate = useInvalidate();
  const [notice, setNotice] = useState("");
  const [weights, setWeights] = useState<Record<string, number>>({ SPY: 40, TLT: 20, GLD: 10, BIL: 30 });
  const [shocks, setShocks] = useState<Record<string, number>>({
    "Índices": -20, "Factores": -18, "Sectores": -20, "Macro y defensivos": 5,
  });
  const [scenarioName, setScenarioName] = useState("");
  const [winProb, setWinProb] = useState(55);
  const [payoff, setPayoff] = useState(1.2);

  const candidates = data.instruments.filter((i) => i.quote);
  const totalWeight = Object.values(weights).reduce((a, b) => a + b, 0);

  const stats = useMemo(() => {
    const chosen = candidates.filter((i) => (weights[i.symbol] ?? 0) > 0);
    if (!chosen.length || totalWeight <= 0) return null;
    const rets = new Map(chosen.map((i) => [i.symbol, new Map(weeklyReturns(i).map((r) => [r.date, r.r]))]));
    const dates = [...(rets.get(chosen[0]?.symbol ?? "")?.keys() ?? [])]
      .filter((d) => chosen.every((i) => rets.get(i.symbol)?.has(d)))
      .sort()
      .slice(-156);
    const portRets = dates.map((d) =>
      chosen.reduce((acc, i) => acc + ((weights[i.symbol] ?? 0) / totalWeight) * (rets.get(i.symbol)?.get(d) ?? 0), 0),
    );
    const mean = portRets.reduce((a, b) => a + b, 0) / Math.max(1, portRets.length);
    const vol = Math.sqrt(portRets.reduce((a, r) => a + (r - mean) ** 2, 0) / Math.max(1, portRets.length - 1)) * Math.sqrt(52) * 100;
    let eq = 1, peak = 1, maxDd = 0;
    for (const r of portRets) {
      eq *= 1 + r;
      peak = Math.max(peak, eq);
      maxDd = Math.min(maxDd, eq / peak - 1);
    }
    const shockImpact = chosen.reduce((acc, i) => {
      const w = (weights[i.symbol] ?? 0) / totalWeight;
      return acc + w * (shocks[i.grp] ?? 0);
    }, 0);
    const vols = chosen.map((i) => ({ symbol: i.symbol, vol: computeSignals(i)?.vol13 ?? 0 }));
    const invTotal = vols.reduce((a, v) => a + (v.vol > 0 ? 1 / v.vol : 0), 0);
    const parity = vols.map((v) => ({
      symbol: v.symbol,
      weight: invTotal > 0 && v.vol > 0 ? (1 / v.vol / invTotal) * 100 : 0,
    }));
    return { vol, maxDd: maxDd * 100, weeks: dates.length, shockImpact, parity, chosen };
  }, [candidates, weights, totalWeight, shocks]);

  const saveScenario = useMutation({
    mutationFn: () => api.saveRiskScenario({ name: scenarioName.trim(), shocks, notes: "" }),
    onSuccess: () => { setNotice("Escenario guardado."); setScenarioName(""); },
    onError: (e) => setNotice(`No se ha podido guardar: ${e.message}`),
    onSettled: invalidate,
  });
  const delScenario = useMutation({
    mutationFn: (id: number) => api.deleteRiskScenario({ id }),
    onError: (e) => setNotice(`No se ha podido eliminar: ${e.message}`),
    onSettled: invalidate,
  });

  const kelly = payoff > 0 ? (winProb / 100) - (1 - winProb / 100) / payoff : 0;

  return (
    <div className="space-y-8">
      <section aria-label="Cartera de prueba y riesgo">
        <h3 className="text-lg font-bold">Cartera de prueba: volatilidad, caída y estrés</h3>
        <p className="mt-1 max-w-3xl text-sm text-[var(--dim)]">
          Ajusta pesos sobre los instrumentos del panel y mira la volatilidad realizada y la
          caída máxima de los últimos 3 años semanales, más el impacto de un escenario de
          shocks por grupo. Es una calculadora de riesgo, no una cartera recomendada.
        </p>
        <div className="mt-4 grid gap-6 lg:grid-cols-2">
          <div className="space-y-2">
            {candidates.map((inst) => (
              <div key={inst.id} className="flex items-center gap-3 rounded-lg bg-[var(--surface)] px-3 py-1.5">
                <span className="mono w-14 shrink-0 font-bold">{inst.symbol}</span>
                <span className="hidden min-w-0 flex-1 truncate text-sm text-[var(--dim)] sm:block">{inst.label}</span>
                <input
                  aria-label={`Peso de ${inst.symbol} en porcentaje`}
                  type="range" min={0} max={100} step={1}
                  value={weights[inst.symbol] ?? 0}
                  onChange={(e) => setWeights({ ...weights, [inst.symbol]: Number(e.target.value) })}
                  className="w-32 shrink-0 accent-[var(--accent)]"
                />
                <span className="mono w-14 shrink-0 text-right text-sm">
                  {totalWeight > 0 ? fmtNum(((weights[inst.symbol] ?? 0) / totalWeight) * 100, 0) : 0} %
                </span>
              </div>
            ))}
            {!candidates.length && <p className="text-sm text-[var(--dim)]">Actualiza primero el panel para tener históricos.</p>}
          </div>
          <div>
            {stats ? (
              <dl className="grid grid-cols-2 gap-3">
                {[
                  ["Volatilidad realizada (3 años)", `${fmtNum(stats.vol, 1)} %`],
                  ["Caída máxima (3 años)", fmtPct(stats.maxDd)],
                  ["Impacto del escenario", fmtPct(stats.shockImpact)],
                  ["Semanas usadas", String(stats.weeks)],
                ].map(([k, v]) => (
                  <div key={k} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
                    <dt className="text-xs font-semibold uppercase tracking-wide text-[var(--dim)]">{k}</dt>
                    <dd className="mono mt-1 text-2xl font-bold">{v}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="text-sm text-[var(--dim)]">Da peso a algún instrumento para calcular el riesgo.</p>
            )}
            <h4 className="mt-5 font-bold">Escenario de estrés por grupo (%)</h4>
            <div className="mt-2 grid grid-cols-2 gap-3">
              {SHOCK_GROUPS.map((g) => (
                <div key={g}>
                  <label htmlFor={`shock-${g}`}>{g}</label>
                  <input
                    id={`shock-${g}`} type="number" min={-90} max={90}
                    value={shocks[g] ?? 0}
                    onChange={(e) => setShocks({ ...shocks, [g]: Number(e.target.value) })}
                  />
                </div>
              ))}
            </div>
            <div className="mt-3 flex gap-2">
              <input aria-label="Nombre del escenario" placeholder="Nombre del escenario, ej.: shock de tipos"
                value={scenarioName} onChange={(e) => setScenarioName(e.target.value)} />
              <button type="button" disabled={saveScenario.isPending}
                onClick={() => {
                  if (!scenarioName.trim()) { setNotice("Pon un nombre al escenario para guardarlo."); return; }
                  saveScenario.mutate();
                }}
                className="shrink-0 rounded-full bg-[var(--surface2)] px-4 py-2 text-sm font-semibold disabled:opacity-50">
                Guardar escenario
              </button>
            </div>
            {!!data.riskScenarios.length && (
              <ul className="mt-3 space-y-2">
                {data.riskScenarios.map((s) => (
                  <li key={s.id} className="flex items-center justify-between gap-2 rounded-lg bg-[var(--surface)] px-3 py-2">
                    <button type="button" onClick={() => setShocks({ ...shocks, ...s.shocks })} className="text-left text-sm font-medium">
                      {s.name}
                      <span className="mono block text-xs text-[var(--dim)]">
                        {Object.entries(s.shocks).map(([g, v]) => `${g} ${fmtPct(v, 0)}`).join(" · ")}
                      </span>
                    </button>
                    <button type="button" aria-label={`Eliminar escenario ${s.name}`} onClick={() => delScenario.mutate(s.id)}
                      className="rounded-full p-2 text-[var(--dim)] hover:text-[var(--coral)]">
                      <Trash2 size={16} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {stats && stats.parity.length > 1 && (
              <>
                <h4 className="mt-5 font-bold">Pesos de paridad de riesgo (inversa a la volatilidad)</h4>
                <p className="text-xs text-[var(--dim)]">
                  Referencia mecánica sobre los activos con peso: reparte por volatilidad
                  realizada de 13 semanas, sin tener en cuenta correlaciones.
                </p>
                <ul className="mt-2 flex flex-wrap gap-2">
                  {stats.parity.map((p) => (
                    <li key={p.symbol} className="mono rounded-full bg-[var(--surface2)] px-3 py-1 text-sm">
                      {p.symbol} {fmtNum(p.weight, 0)} %
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </div>
        {notice && <p role="status" className="mt-3 text-sm text-[var(--amber)]">{notice}</p>}
      </section>

      <section aria-label="Tamaño de posición Kelly" className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
        <h3 className="text-lg font-bold">Tamaño de posición: Kelly, con humildad</h3>
        <p className="mt-1 max-w-3xl text-sm text-[var(--dim)]">
          Kelly completo maximiza crecimiento si tus probabilidades fueran exactas; en
          mercados no lo son. La práctica quant habitual usa fracciones (medio o cuarto de
          Kelly) y topes duros por posición.
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <div>
            <label htmlFor="kelly-p">Probabilidad de acierto estimada (%)</label>
            <input id="kelly-p" type="number" min={1} max={99} value={winProb} onChange={(e) => setWinProb(Number(e.target.value))} />
          </div>
          <div>
            <label htmlFor="kelly-b">Ratio ganancia/pérdida</label>
            <input id="kelly-b" type="number" min={0.1} max={20} step={0.1} value={payoff} onChange={(e) => setPayoff(Number(e.target.value))} />
          </div>
          <dl className="mono grid grid-cols-3 gap-2 text-center">
            <div className="rounded-lg bg-[var(--surface2)] p-2">
              <dt className="text-xs text-[var(--dim)]">Kelly</dt>
              <dd className="font-bold">{fmtNum(Math.max(0, kelly) * 100, 1)} %</dd>
            </div>
            <div className="rounded-lg bg-[var(--surface2)] p-2">
              <dt className="text-xs text-[var(--dim)]">½ Kelly</dt>
              <dd className="font-bold">{fmtNum(Math.max(0, kelly) * 50, 1)} %</dd>
            </div>
            <div className="rounded-lg bg-[var(--surface2)] p-2">
              <dt className="text-xs text-[var(--dim)]">¼ Kelly</dt>
              <dd className="font-bold">{fmtNum(Math.max(0, kelly) * 25, 1)} %</dd>
            </div>
          </dl>
        </div>
        {kelly <= 0 && (
          <p className="mt-2 text-sm text-[var(--coral)]">
            Con esos números la esperanza es negativa o nula: Kelly dice tamaño cero.
          </p>
        )}
      </section>
    </div>
  );
}

/* ---------------- Biblioteca ---------------- */

const BOOKS: { key: string; title: string; author: string; group: string }[] = [
  // Divulgación e historias quant
  { key: "hedge-fund-market-wizards", title: "Hedge Fund Market Wizards", author: "Jack Schwager", group: "Divulgación e historias quant" },
  { key: "new-market-wizards", title: "The New Market Wizards", author: "Jack Schwager", group: "Divulgación e historias quant" },
  { key: "unknown-market-wizards", title: "Unknown Market Wizards", author: "Jack Schwager", group: "Divulgación e historias quant" },
  { key: "the-quants", title: "The Quants", author: "Scott Patterson", group: "Divulgación e historias quant" },
  { key: "man-who-solved", title: "The Man Who Solved the Markets", author: "Gregory Zuckerman", group: "Divulgación e historias quant" },
  { key: "mastering-cycle", title: "Mastering the Market Cycle", author: "Howard Marks", group: "Divulgación e historias quant" },
  { key: "inside-house-money", title: "Inside the House of Money", author: "Steven Drobny y Niall Ferguson", group: "Divulgación e historias quant" },
  { key: "invisible-hands", title: "The Invisible Hands", author: "Steven Drobny, Nouriel Roubini y Jared Diamond", group: "Divulgación e historias quant" },
  { key: "alpha-masters", title: "The Alpha Masters", author: "Maneet Ahuja", group: "Divulgación e historias quant" },
  { key: "inside-black-box", title: "Inside the Black Box", author: "Rishi Narang", group: "Divulgación e historias quant" },
  { key: "keeping-up-quants", title: "Keeping Up with the Quants", author: "Thomas Davenport y Jinho Kim", group: "Divulgación e historias quant" },
  // Inversión cuantitativa y cartera
  { key: "fabozzi-markowitz", title: "The Theory and Practice of Investment Management", author: "Fabozzi y Markowitz (Wiley)", group: "Inversión cuantitativa y gestión de cartera" },
  { key: "ang-asset-management", title: "Asset Management: A Systematic Approach to Factor Investing", author: "Andrew Ang (Oxford)", group: "Inversión cuantitativa y gestión de cartera" },
  { key: "running-money", title: "Running Money", author: "Stewart, Piros y Heisler (McGraw Hill)", group: "Inversión cuantitativa y gestión de cartera" },
  { key: "grinold-kahn", title: "Active Portfolio Management", author: "Grinold y Kahn (McGraw-Hill)", group: "Inversión cuantitativa y gestión de cartera" },
  { key: "fabozzi-econometrics", title: "The Basics of Financial Econometrics", author: "Fabozzi, Focardi, Rachev y Arshanapalli (Wiley)", group: "Inversión cuantitativa y gestión de cartera" },
  { key: "ilmanen-expected-returns", title: "Expected Returns", author: "Antti Ilmanen (Wiley)", group: "Inversión cuantitativa y gestión de cartera" },
  { key: "beyond-smart-beta", title: "Beyond Smart Beta", author: "Kula, Raab y Stahn (Wiley Finance)", group: "Inversión cuantitativa y gestión de cartera" },
  { key: "sironi-modern-portfolio", title: "Modern Portfolio Management: From Markowitz to Probabilistic Scenario Optimization", author: "Paolo Sironi (Risk Books)", group: "Inversión cuantitativa y gestión de cartera" },
  // Trading algorítmico
  { key: "chan-quantitative-trading", title: "Quantitative Trading: How to Build Your Own Algorithmic Trading Business", author: "Ernest Chan (Wiley)", group: "Trading y estrategias algorítmicas" },
  { key: "chan-algorithmic-trading", title: "Algorithmic Trading: Winning Strategies and Their Rationale", author: "Ernest Chan (Wiley)", group: "Trading y estrategias algorítmicas" },
  // ML en finanzas
  { key: "elements-statistical-learning", title: "The Elements of Statistical Learning", author: "Hastie, Tibshirani y Friedman (Springer)", group: "Machine learning y aplicaciones en finanzas" },
  { key: "ml-blueprints-finance", title: "Machine Learning & Data Science Blueprints for Finance", author: "Tatsat, Puri y Lookabaugh (O'Reilly)", group: "Machine learning y aplicaciones en finanzas" },
];

function Library({ data }: { data: State }) {
  const invalidate = useInvalidate();
  const [notice, setNotice] = useState("");
  const readingMap = new Map(data.reading.map((r) => [r.bookKey, r]));
  const setReading = useMutation({
    mutationFn: (args: { bookKey: string; status: "pendiente" | "leyendo" | "leido" | "releyendo"; notes: string }) =>
      api.setReading(args),
    onError: (e) => setNotice(`No se ha podido guardar: ${e.message}`),
    onSettled: invalidate,
  });
  const groups = [...new Set(BOOKS.map((b) => b.group))];
  const read = BOOKS.filter((b) => readingMap.get(b.key)?.status === "leido").length;

  return (
    <div className="space-y-8">
      <div>
        <h3 className="text-lg font-bold">Bibliografía recomendada por José Suárez-Lledó</h3>
        <p className="mt-1 max-w-3xl text-sm text-[var(--dim)]">
          La lista de tu markdown adjunto, tal cual, con tu estado de lectura guardado.
          Leídos: {read} de {BOOKS.length}.
        </p>
        <div className="mt-3 h-2 rounded-full bg-[var(--surface2)]">
          <div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${(read / BOOKS.length) * 100}%` }} />
        </div>
        {notice && <p role="status" className="mt-2 text-sm text-[var(--amber)]">{notice}</p>}
      </div>
      {groups.map((g) => (
        <section key={g} aria-label={g}>
          <h4 className="font-bold">{g}</h4>
          <ul className="mt-2 space-y-2">
            {BOOKS.filter((b) => b.group === g).map((b) => {
              const r = readingMap.get(b.key);
              return (
                <li key={b.key} className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3">
                  <div className="min-w-0">
                    <p className="font-medium">{b.title}</p>
                    <p className="text-sm text-[var(--dim)]">{b.author}</p>
                  </div>
                  <select
                    aria-label={`Estado de lectura de ${b.title}`}
                    value={r?.status ?? "pendiente"}
                    onChange={(e) => setReading.mutate({
                      bookKey: b.key,
                      status: e.target.value as "pendiente" | "leyendo" | "leido" | "releyendo",
                      notes: r?.notes ?? "",
                    })}
                    className="w-36 shrink-0"
                  >
                    {["pendiente", "leyendo", "leido", "releyendo"].map((s) => (
                      <option key={s} value={s}>{STATUS_LABELS[s]}</option>
                    ))}
                  </select>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
