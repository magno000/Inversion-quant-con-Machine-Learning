import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { api, type MacroSnapshot } from "./api";
import { fmtDateTime, fmtNum } from "./lib";

const BLOCKS: [string, string][] = [
  ["crecimiento", "Crecimiento"], ["inflacion", "Inflación"], ["politica", "Política"],
  ["liquidez", "Liquidez"], ["riesgo", "Riesgo"],
];
const COLORS: Record<string, string> = {
  crecimiento: "#2f9e6e", inflacion: "#d9534f", politica: "#7b5ea7",
  liquidez: "#2a7fbf", riesgo: "#e08a00",
};

export function Macro() {
  const qc = useQueryClient();
  const [costBps, setCostBps] = useState(10);
  const macro = useQuery({ queryKey: ["macro"], queryFn: () => api.getMacro({}) });
  const refresh = useMutation({
    mutationFn: () => api.refreshMacro({}),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["macro"] }),
  });
  const backtest = useMutation({
    mutationFn: (save: boolean) => api.runMacroBacktest({ costBps, save }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["state"] }),
  });
  const snap: MacroSnapshot | null = macro.data?.snapshot ?? null;
  const cur = snap?.current;
  const m = backtest.data?.metrics as
    | Record<string, { months: number; cagrPct: number; volPct: number; maxDrawdownPct: number; sharpe: number }>
    | undefined;

  return (
    <section>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Macro Monitor</h1>
          <p className="text-sm text-[var(--dim)]">
            Régimen macro con datos reales de FRED, CBOE y GDPNow (Fed de Atlanta).
            {snap && <> Última descarga: {fmtDateTime(snap.fetchedAt)} · {snap.okSources}/{snap.totalSources} fuentes.</>}
          </p>
        </div>
        <button type="button" disabled={refresh.isPending} onClick={() => refresh.mutate()}
          className="rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-50">
          {refresh.isPending ? "Descargando…" : snap ? "Actualizar datos macro" : "Descargar datos macro"}
        </button>
      </div>
      {refresh.error && <p className="mt-3 text-sm text-[var(--coral)]">{String(refresh.error)}</p>}
      {!snap && !macro.isPending && (
        <p className="mt-8 text-[var(--dim)]">
          Aún no hay lectura macro guardada. Pulsa «Descargar datos macro» para bajar las
          series de FRED/CBOE/GDPNow y calcular el régimen.
        </p>
      )}
      {snap && cur && (
        <>
          <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
              <p className="text-xs font-bold uppercase text-[var(--dim)]">Régimen macro · {cur.month}</p>
              <p className="mt-1 text-xl font-bold">{cur.regime}</p>
              <p className="text-sm text-[var(--dim)]">Probabilidad HMM {fmtNum(cur.regimeProb, 0)} %</p>
            </div>
            {BLOCKS.map(([key, label]) => (
              <div key={key} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
                <p className="text-xs font-bold uppercase" style={{ color: COLORS[key] }}>{label}</p>
                <p className="mt-1 text-xl font-bold">
                  {fmtNum((cur as unknown as Record<string, number | null>)[key], 2)}σ
                </p>
              </div>
            ))}
          </div>

          <h2 className="mt-8 text-lg font-bold">Compuestos macro (histórico)</h2>
          <div className="mt-2 h-72 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-2">
            <ResponsiveContainer>
              <LineChart data={snap.history}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="month" minTickGap={60} />
                <YAxis domain={[-3, 3]} />
                <Tooltip />
                <Legend />
                {BLOCKS.map(([key, label]) => (
                  <Line key={key} type="monotone" dataKey={key} name={label}
                    stroke={COLORS[key]} dot={false} strokeWidth={1.6} />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>

          <h2 className="mt-8 text-lg font-bold">Asignación derivada del régimen</h2>
          <div className="mt-2 flex flex-wrap gap-2">
            {Object.entries(snap.allocation).map(([s, w]) => (
              <span key={s} className="rounded-full bg-[var(--surface2)] px-3 py-1 text-sm font-semibold">
                {s} {w} %
              </span>
            ))}
          </div>

          <h2 className="mt-8 text-lg font-bold">Backtest de la regla de régimen</h2>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <label className="text-sm">Coste por rotación (pb)
              <input type="number" min={0} max={200} value={costBps}
                onChange={(e) => setCostBps(Number(e.target.value))}
                className="ml-2 w-20 rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-1" />
            </label>
            <button type="button" disabled={backtest.isPending}
              onClick={() => backtest.mutate(false)}
              className="rounded-full bg-[var(--surface2)] px-4 py-2 text-sm font-semibold disabled:opacity-50">
              Ejecutar backtest
            </button>
            <button type="button" disabled={backtest.isPending}
              onClick={() => backtest.mutate(true)}
              className="rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-50">
              Ejecutar y guardar en el laboratorio
            </button>
          </div>
          {backtest.error && <p className="mt-2 text-sm text-[var(--coral)]">{String(backtest.error)}</p>}
          {backtest.data && m && (
            <>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="text-left text-[var(--dim)]">
                    <th className="py-1">Serie</th><th>Meses</th><th>CAGR</th><th>Volatilidad</th>
                    <th>Caída máxima</th><th>Sharpe</th></tr></thead>
                  <tbody>
                    {([["strategy", "Regla Macro Monitor"], ["spy", "SPY buy-and-hold"],
                       ["balanced6040", "60/40 SPY/IEF"]] as const).map(([k, label]) => (
                      <tr key={k} className="border-t border-[var(--border)]">
                        <td className="py-1 font-semibold">{label}</td>
                        <td>{m[k]?.months}</td><td>{fmtNum(m[k]?.cagrPct)} %</td>
                        <td>{fmtNum(m[k]?.volPct)} %</td><td>{fmtNum(m[k]?.maxDrawdownPct)} %</td>
                        <td>{fmtNum(m[k]?.sharpe)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-3 h-72 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-2">
                <ResponsiveContainer>
                  <LineChart data={backtest.data.curve}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="date" minTickGap={60} />
                    <YAxis />
                    <Tooltip />
                    <Legend />
                    <Line type="monotone" dataKey="equity" name="Regla macro" stroke="#2f9e6e" dot={false} />
                    <Line type="monotone" dataKey="spy" name="SPY" stroke="#888" dot={false} />
                    <Line type="monotone" dataKey="balanced" name="60/40" stroke="#2a7fbf" dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              {backtest.data.runId != null && (
                <p className="mt-2 text-sm text-[var(--dim)]">
                  Guardado en el laboratorio como ejecución #{backtest.data.runId}.
                </p>
              )}
            </>
          )}

          <h2 className="mt-8 text-lg font-bold">Series y fuentes</h2>
          <p className="text-sm text-[var(--dim)]">
            {snap.methodology} Miembros: {snap.replicaCount} réplica fiel, {snap.proxyCount} reconstrucción proxy.
          </p>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-[var(--dim)]">
                <th className="py-1">Serie</th><th>Bloque</th><th>Fuente</th><th>Tipo</th>
                <th>Última obs.</th><th>Disponible desde</th><th>Valor</th><th>z</th></tr></thead>
              <tbody>
                {snap.readings.map((r) => (
                  <tr key={r.id} className="border-t border-[var(--border)]">
                    <td className="py-1">{r.label} <span className="text-[var(--dim)]">({r.id})</span></td>
                    <td>{r.block}</td><td>{r.source}</td>
                    <td>{r.kind === "replica" ? "Réplica" : "Proxy"}</td>
                    <td>{r.lastObservationDate ?? "—"}</td>
                    <td>{r.availableFrom ?? "—"}</td>
                    <td>{r.error ? <span className="text-[var(--coral)]">{r.error}</span> : fmtNum(r.value)}</td>
                    <td>{fmtNum(r.z)}σ</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
