import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer,
  Tooltip, XAxis, YAxis,
} from "recharts";
import { Plus, RefreshCw, Search, Trash2, X } from "lucide-react";
import { api } from "./api";

import {
  computeSignals, fmtDate, fmtDateTime, fmtNum, fmtPct, regimeProxy,
  type Instrument, type State,
} from "./lib";

const GROUPS = ["Todos", "Índices", "Factores", "Sectores", "Macro y defensivos"];
const LINE_COLORS = ["#0e7c6b", "#d99a2b", "#5b8dd9", "#c74b36", "#8a6fd6", "#3aa6a0", "#b45f9e", "#7a9a3d"];

function tone(v: number) {
  return v > 0.05 ? "text-[var(--accent)]" : v < -0.05 ? "text-[var(--coral)]" : "text-[var(--dim)]";
}

export function Panel({ data }: { data: State }) {
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["state"] });
  const [group, setGroup] = useState("Todos");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Instrument | null>(null);
  const [chartGroup, setChartGroup] = useState("Índices");
  const [notice, setNotice] = useState("");
  const [newSymbol, setNewSymbol] = useState("");
  const [newLabel, setNewLabel] = useState("");
  const [newGroup, setNewGroup] = useState("Índices");

  const refresh = useMutation({
    mutationFn: () => api.refreshPanel({}),
    onError: () => setNotice("La actualización ha fallado; se conserva la última lectura guardada."),
    onSettled: invalidate,
  });
  const add = useMutation({
    mutationFn: () => api.addInstrument({ symbol: newSymbol.trim(), label: newLabel.trim(), grp: newGroup }),
    onSuccess: (r) => {
      setNotice(r.lookupError
        ? `${r.symbol} se ha añadido, pero no se han podido descargar sus datos: ${r.lookupError}`
        : `${r.symbol} añadido al panel con su histórico semanal.`);
      setNewSymbol(""); setNewLabel("");
    },
    onError: (e) => setNotice(`No se ha podido añadir: ${e.message}`),
    onSettled: invalidate,
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.removeInstrument({ id }),
    onError: (e) => setNotice(`No se ha podido quitar: ${e.message}`),
    onSettled: invalidate,
  });

  const regime = useMemo(() => regimeProxy(data.instruments), [data.instruments]);
  const signals = useMemo(() => {
    const m = new Map<string, ReturnType<typeof computeSignals>>();
    for (const i of data.instruments) m.set(i.symbol, computeSignals(i));
    return m;
  }, [data.instruments]);

  const visible = data.instruments.filter((i) =>
    (group === "Todos" || i.grp === group) &&
    (i.symbol.toLowerCase().includes(search.toLowerCase()) ||
      i.label.toLowerCase().includes(search.toLowerCase())),
  );
  const withData = data.instruments.filter((i) => i.quote);

  const factorSpreads = ["MTUM", "VLUE", "VUG", "QUAL", "USMV"].map((sym) => {
    const s = signals.get(sym);
    const spy = signals.get("SPY");
    const inst = data.instruments.find((i) => i.symbol === sym);
    return { sym, label: inst?.label ?? sym, rel13: s && spy ? s.mom13 - spy.mom13 : null, rel52: s && spy ? s.mom52 - spy.mom52 : null, mom52: s?.mom52 ?? null };
  }).filter((f) => f.rel13 != null);

  const chartData = useMemo(() => {
    const insts = data.instruments.filter((i) => i.grp === chartGroup && i.quote).slice(0, 8);
    if (!insts.length) return { rows: [] as Record<string, number | string>[], insts };
    const base = new Map<string, number>();
    for (const inst of insts) {
      const pts = (inst.quote?.history ?? []).slice(-104);
      base.set(inst.symbol, pts[0]?.close ?? 1);
    }
    const dates = [...new Set(insts.flatMap((i) => (i.quote?.history ?? []).slice(-104).map((p) => p.date)))].sort();
    const rows = dates.map((date) => {
      const row: Record<string, number | string> = { date };
      for (const inst of insts) {
        const pt = inst.quote?.history.find((p) => p.date === date);
        if (pt) row[inst.symbol] = Math.round((pt.close / (base.get(inst.symbol) ?? 1)) * 1000) / 10;
      }
      return row;
    });
    return { rows, insts };
  }, [data.instruments, chartGroup]);

  const selSignals = selected ? signals.get(selected.symbol) : null;
  const selChart = useMemo(() => {
    if (!selected?.quote) return [];
    const pts = selected.quote.history.slice(-156);
    return pts.map((p, idx) => {
      const window = pts.slice(Math.max(0, idx - 39), idx + 1).map((x) => x.close);
      const ma40 = window.length >= 40 ? window.reduce((a, b) => a + b, 0) / window.length : null;
      return { date: p.date, cierre: p.close, media40: ma40 ? Math.round(ma40 * 100) / 100 : null };
    });
  }, [selected]);

  return (
    <div className="space-y-8">
      {/* Termómetro de régimen proxy */}
      <section aria-label="Lectura de régimen proxy">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="mono text-xs uppercase tracking-widest text-[var(--dim)]">
              Panel de seguimiento · lectura de mercado
            </p>
            <h2 className="mt-1 text-3xl font-extrabold leading-tight">
              Régimen proxy: <span className="text-[var(--accent)]">{regime.label}</span>
            </h2>
            <p className="mt-1 max-w-2xl text-sm text-[var(--dim)]">
              Termómetro transparente calculado sobre los ETF seguidos (tendencia, crédito,
              volatilidad, dólar, tipos y materias primas). No es el HMM macro del Macro
              Monitor ni una recomendación: es una regla de lectura para contrastar con tu
              propio criterio.
            </p>
          </div>
          <div className="flex flex-col items-start gap-1">
            <button
              type="button"
              onClick={() => refresh.mutate()}
              disabled={refresh.isPending}
              className="inline-flex items-center gap-2 rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-50"
            >
              <RefreshCw size={16} className={refresh.isPending ? "animate-spin" : ""} />
              {refresh.isPending ? "Actualizando…" : "Actualizar datos"}
            </button>
            <span className="text-xs text-[var(--dim)]" role="status">
              {refresh.isPending
                ? "Actualizando…"
                : data.status.error
                  ? `Última actualización con errores: ${data.status.error}`
                  : data.status.lastUpdatedAt
                    ? `Última actualización ${fmtDateTime(data.status.lastUpdatedAt)}`
                    : "Todavía sin actualización registrada"}
            </span>
            <span className="text-xs text-[var(--dim)]">
              Actualización automática configurable en el servidor; también puedes forzarla con el botón.
            </span>
          </div>
        </div>

        <div className="mt-4" aria-label={`Puntuación de régimen ${regime.score.toFixed(2)} de -2 a 2`}>
          <div className="relative h-3 rounded-full bg-gradient-to-r from-[var(--coral)] via-[var(--amber)] to-[var(--accent)]">
            <div
              className="absolute top-1/2 h-6 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded bg-[var(--text)]"
              style={{ left: `${((regime.score + 2) / 4) * 100}%` }}
            />
          </div>
          <div className="mono mt-1 flex justify-between text-[11px] text-[var(--dim)]">
            <span>Estrés −2</span><span>Neutral 0</span><span>Risk-on +2</span>
          </div>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {regime.components.map((c) => (
            <article key={c.name} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="font-semibold">{c.name}</h3>
                <span className={`mono text-sm font-semibold ${tone(c.score)}`}>
                  {c.score > 0 ? "+" : ""}{c.score.toFixed(2).replace(".", ",")}
                </span>
              </div>
              <p className="mt-0.5 text-sm font-medium text-[var(--accent)]">{c.reading}</p>
              <p className="mt-1 text-sm text-[var(--dim)]">{c.detail}</p>
              <div className="relative mt-3 h-1.5 rounded-full bg-[var(--surface2)]" aria-hidden>
                <div className="absolute left-1/2 top-[-2px] h-2.5 w-px bg-[var(--dim)]" />
                <div
                  className="absolute top-0 h-full rounded-full"
                  style={{
                    left: c.score >= 0 ? "50%" : `${50 + (c.score / 2) * 50}%`,
                    width: `${(Math.abs(c.score) / 2) * 50}%`,
                    background: c.score >= 0 ? "var(--accent)" : "var(--coral)",
                  }}
                />
              </div>
            </article>
          ))}
          <article className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="font-semibold">Amplitud</h3>
              <span className="mono text-sm font-semibold">{regime.breadth != null ? `${fmtNum(regime.breadth, 0)} %` : "—"}</span>
            </div>
            <p className="mt-0.5 text-sm font-medium text-[var(--accent)]">
              {regime.breadth == null ? "sin datos" : regime.breadth > 65 ? "participación amplia" : regime.breadth > 40 ? "participación parcial" : "participación estrecha"}
            </p>
            <p className="mt-1 text-sm text-[var(--dim)]">
              Porcentaje de índices, factores y sectores seguidos por encima de su media de
              40 semanas. Una subida con amplitud estrecha depende de pocos nombres.
            </p>
          </article>
        </div>
        {notice && <p role="status" className="mt-3 text-sm text-[var(--amber)]">{notice}</p>}
        {!withData.length && (
          <p className="mt-4 rounded-[var(--radius)] border border-dashed border-[var(--border)] p-4 text-sm text-[var(--dim)]">
            Aún no hay cotizaciones descargadas. Pulsa «Actualizar datos» para traer precio e
            histórico semanal de los {data.instruments.length} instrumentos del universo de referencia.
          </p>
        )}
      </section>

      {/* Factores */}
      {factorSpreads.length > 0 && (
        <section aria-label="Factores frente al mercado">
          <h3 className="text-xl font-bold">Factores frente a S&P 500</h3>
          <p className="mt-1 text-sm text-[var(--dim)]">
            Fuerza relativa de cada factor (diferencia de rentabilidad frente a SPY). Es
            historia reciente, no una previsión de qué factor ganará.
          </p>
          <div className="mt-3 overflow-hidden rounded-[var(--radius)] border border-[var(--border)]">
            <table className="w-full text-sm">
              <thead className="bg-[var(--surface2)] text-left text-xs uppercase tracking-wide text-[var(--dim)]">
                <tr>
                  <th className="px-3 py-2 font-semibold">Factor</th>
                  <th className="px-3 py-2 text-right font-semibold">Rel. 13s</th>
                  <th className="px-3 py-2 text-right font-semibold">Rel. 52s</th>
                  <th className="hidden px-3 py-2 text-right font-semibold sm:table-cell">Abs. 52s</th>
                </tr>
              </thead>
              <tbody>
                {factorSpreads.map((f) => (
                  <tr key={f.sym} className="border-t border-[var(--border)] bg-[var(--surface)]">
                    <td className="px-3 py-2"><span className="mono font-semibold">{f.sym}</span> <span className="text-[var(--dim)]">{f.label}</span></td>
                    <td className={`mono px-3 py-2 text-right font-semibold ${tone(f.rel13 ?? 0)}`}>{fmtPct(f.rel13)}</td>
                    <td className={`mono px-3 py-2 text-right ${tone(f.rel52 ?? 0)}`}>{fmtPct(f.rel52)}</td>
                    <td className={`mono hidden px-3 py-2 text-right sm:table-cell ${tone(f.mom52 ?? 0)}`}>{fmtPct(f.mom52)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Gráfico rebased */}
      <section aria-label="Evolución comparada">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xl font-bold">Evolución comparada · 2 años</h3>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Grupo del gráfico">
            {GROUPS.slice(1).map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setChartGroup(g)}
                aria-pressed={chartGroup === g}
                className={`rounded-full px-3 py-1 text-sm font-medium ${chartGroup === g ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--surface2)] text-[var(--dim)]"}`}
              >
                {g}
              </button>
            ))}
          </div>
        </div>
        <p className="mt-1 text-sm text-[var(--dim)]">
          Cierres semanales rebasados a 100 al inicio de la ventana. Cierres devueltos por el
          proveedor, sin asumir ajuste por dividendos.
        </p>
        {chartData.rows.length > 2 ? (
          <>
            <div className="mt-3 h-72 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-2">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData.rows} margin={{ top: 8, right: 12, bottom: 4, left: 0 }}>
                  <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: "var(--dim)" }} tickFormatter={(d: string) => fmtDate(d)} minTickGap={60} />
                  <YAxis tick={{ fontSize: 11, fill: "var(--dim)" }} domain={["auto", "auto"]} width={44} />
                  <Tooltip
                    contentStyle={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, fontSize: 12 }}
                    labelFormatter={(d) => fmtDate(String(d))}
                  />
                  <ReferenceLine y={100} stroke="var(--dim)" strokeDasharray="4 4" />
                  {chartData.insts.map((inst, i) => (
                    <Line key={inst.symbol} type="monotone" dataKey={inst.symbol} name={`${inst.symbol} · ${inst.label}`}
                      stroke={LINE_COLORS[i % LINE_COLORS.length]} strokeWidth={2} dot={false} connectNulls />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </div>
            <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--dim)]">
              {chartData.insts.map((inst, i) => (
                <li key={inst.symbol} className="flex items-center gap-1.5">
                  <span className="inline-block h-2 w-4 rounded" style={{ background: LINE_COLORS[i % LINE_COLORS.length] }} />
                  <span className="mono font-semibold text-[var(--text)]">{inst.symbol}</span> {inst.label}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="mt-3 text-sm text-[var(--dim)]">Sin histórico suficiente para graficar este grupo todavía.</p>
        )}
      </section>

      {/* Tabla de señales */}
      <section aria-label="Señales por instrumento">
        <h3 className="text-xl font-bold">Señales por instrumento</h3>
        <p className="mt-1 max-w-3xl text-sm text-[var(--dim)]">
          Reglas fijas y auditables sobre cierres semanales: tendencia (precio y media de 10
          semanas frente a media de 40), momentum a 13/26/52 semanas, volatilidad realizada
          de 13 semanas, distancia al máximo de 52 semanas y RSI semanal. La puntuación
          (−3 a +3) suma tres votos: precio sobre media larga, media corta sobre larga y
          momentum de 26 semanas positivo.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1" role="group" aria-label="Filtrar por grupo">
            {GROUPS.map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setGroup(g)}
                aria-pressed={group === g}
                className={`rounded-full px-3 py-1 text-sm font-medium ${group === g ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--surface2)] text-[var(--dim)]"}`}
              >
                {g}
              </button>
            ))}
          </div>
          <div className="relative min-w-44 flex-1 sm:max-w-64">
            <Search size={16} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--dim)]" />
            <input
              aria-label="Buscar instrumento"
              placeholder="Buscar ticker o nombre"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-8"
            />
          </div>
        </div>

        <div className="mt-3 space-y-2">
          {visible.map((inst) => {
            const s = signals.get(inst.symbol);
            const err = data.status.items[inst.symbol]?.error;
            return (
              <article key={inst.id} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3">
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setSelected(selected?.id === inst.id ? null : inst)}
                    aria-expanded={selected?.id === inst.id}
                    className="min-w-0 text-left"
                  >
                    <span className="mono font-bold">{inst.symbol}</span>{" "}
                    <span className="font-medium">{inst.label}</span>
                    <span className="block truncate text-xs text-[var(--dim)]">
                      {inst.quote?.name ?? "Sin datos aún"} · {inst.grp}
                      {s ? ` · último cierre semanal ${fmtDate(s.lastDate)}` : ""}
                    </span>
                  </button>
                  <div className="flex shrink-0 items-center gap-2">
                    <div className="text-right">
                      <div className="mono font-bold">
                        {inst.quote?.price != null ? `${fmtNum(inst.quote.price)} ${inst.quote.currency ?? ""}` : "—"}
                      </div>
                      <div className={`mono text-xs ${tone(inst.quote?.changePercent ?? 0)}`}>
                        semana {fmtPct(inst.quote?.changePercent, 2)}
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-label={`Quitar ${inst.symbol} del panel`}
                      onClick={() => remove.mutate(inst.id)}
                      className="rounded-full p-2 text-[var(--dim)] hover:text-[var(--coral)]"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>
                {err && <p className="mt-1 text-xs text-[var(--amber)]">Última actualización fallida: {err}. Se conserva la lectura anterior.</p>}
                {s ? (
                  <dl className="mono mt-3 grid grid-cols-3 gap-2 text-center text-xs sm:grid-cols-6">
                    <div className="rounded-lg bg-[var(--surface2)] px-1 py-2">
                      <dt className="text-[var(--dim)]">Tendencia</dt>
                      <dd className={`mt-0.5 font-bold ${s.trend === "alcista" ? "text-[var(--accent)]" : s.trend === "bajista" ? "text-[var(--coral)]" : ""}`}>
                        {s.trend} ({s.score > 0 ? "+" : ""}{s.score})
                      </dd>
                    </div>
                    <div className="rounded-lg bg-[var(--surface2)] px-1 py-2">
                      <dt className="text-[var(--dim)]">Mom. 13s</dt>
                      <dd className={`mt-0.5 font-semibold ${tone(s.mom13)}`}>{fmtPct(s.mom13)}</dd>
                    </div>
                    <div className="rounded-lg bg-[var(--surface2)] px-1 py-2">
                      <dt className="text-[var(--dim)]">Mom. 26s</dt>
                      <dd className={`mt-0.5 font-semibold ${tone(s.mom26)}`}>{fmtPct(s.mom26)}</dd>
                    </div>
                    <div className="rounded-lg bg-[var(--surface2)] px-1 py-2">
                      <dt className="text-[var(--dim)]">Mom. 52s</dt>
                      <dd className={`mt-0.5 font-semibold ${tone(s.mom52)}`}>{fmtPct(s.mom52)}</dd>
                    </div>
                    <div className="rounded-lg bg-[var(--surface2)] px-1 py-2">
                      <dt className="text-[var(--dim)]">Vol. 13s</dt>
                      <dd className="mt-0.5 font-semibold">{fmtNum(s.vol13, 0)} %</dd>
                    </div>
                    <div className="rounded-lg bg-[var(--surface2)] px-1 py-2">
                      <dt className="text-[var(--dim)]">RSI · máx52</dt>
                      <dd className="mt-0.5 font-semibold">{fmtNum(s.rsi, 0)} · {fmtPct(s.drawdown52)}</dd>
                    </div>
                  </dl>
                ) : (
                  <p className="mt-2 text-sm text-[var(--dim)]">Sin histórico suficiente para calcular señales.</p>
                )}
                {selected?.id === inst.id && s && (
                  <div className="mt-3 border-t border-[var(--border)] pt-3">
                    <div className="flex items-center justify-between">
                      <h4 className="font-semibold">{inst.symbol} · cierre semanal y media de 40 semanas (3 años)</h4>
                      <button type="button" aria-label="Cerrar detalle" onClick={() => setSelected(null)} className="rounded-full p-1.5 text-[var(--dim)]">
                        <X size={16} />
                      </button>
                    </div>
                    <div className="mt-2 h-56">
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={selChart} margin={{ top: 6, right: 10, bottom: 4, left: 0 }}>
                          <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" />
                          <XAxis dataKey="date" tick={{ fontSize: 11, fill: "var(--dim)" }} tickFormatter={(d: string) => fmtDate(d)} minTickGap={60} />
                          <YAxis tick={{ fontSize: 11, fill: "var(--dim)" }} domain={["auto", "auto"]} width={48} />
                          <Tooltip
                            contentStyle={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, fontSize: 12 }}
                            labelFormatter={(d) => fmtDate(String(d))}
                          />
                          <Line type="monotone" dataKey="cierre" name="Cierre semanal" stroke="var(--accent)" strokeWidth={2} dot={false} />
                          <Line type="monotone" dataKey="media40" name="Media 40 semanas" stroke="var(--amber)" strokeWidth={1.5} dot={false} connectNulls />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                    <p className="mt-2 text-sm text-[var(--dim)]">
                      Media de 10 semanas {fmtNum(selSignals?.ma10)} · media de 40 semanas {fmtNum(selSignals?.ma40)} ·
                      cotización con fecha {fmtDateTime(inst.quote?.asOf)} (Madrid).
                    </p>
                  </div>
                )}
              </article>
            );
          })}
          {!visible.length && <p className="text-sm text-[var(--dim)]">Ningún instrumento coincide con el filtro.</p>}
        </div>

        <form
          className="mt-4 rounded-[var(--radius)] border border-dashed border-[var(--border)] bg-[var(--surface)] p-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!newSymbol.trim()) { setNotice("Escribe un ticker para añadirlo, por ejemplo XEON o CSPX."); return; }
            add.mutate();
          }}
        >
          <h4 className="font-semibold">Añadir instrumento al seguimiento</h4>
          <div className="mt-3 grid gap-3 sm:grid-cols-4">
            <div>
              <label htmlFor="new-symbol">Ticker</label>
              <input id="new-symbol" value={newSymbol} onChange={(e) => setNewSymbol(e.target.value.toUpperCase())} placeholder="SPY" />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="new-label">Nombre que quieres ver (opcional)</label>
              <input id="new-label" value={newLabel} onChange={(e) => setNewLabel(e.target.value)} placeholder="S&P 500" />
            </div>
            <div>
              <label htmlFor="new-group">Grupo</label>
              <select id="new-group" value={newGroup} onChange={(e) => setNewGroup(e.target.value)}>
                {GROUPS.slice(1).map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
            </div>
          </div>
          <button type="submit" disabled={add.isPending} className="mt-3 inline-flex items-center gap-2 rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-50">
            <Plus size={16} /> {add.isPending ? "Descargando…" : "Añadir y descargar datos"}
          </button>
        </form>
      </section>
    </div>
  );
}
