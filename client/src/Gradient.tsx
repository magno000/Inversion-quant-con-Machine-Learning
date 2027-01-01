import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { api, type GradientResult, type ForestResult } from "./api";
import { fmtNum, fmtPct } from "./lib";

const card = "rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4";
const btn = "rounded-full bg-[var(--surface2)] px-4 py-2 text-sm font-semibold disabled:opacity-50";
const btnPrimary = "rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-50";
const input = "ml-2 w-20 rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-1";

function MetricsTable({ metrics, labels }: {
  metrics: GradientResult["backtest"]["metrics"] | ForestResult["backtest"]["metrics"];
  labels: [string, string][];
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr className="text-left text-[var(--dim)]">
          <th className="py-1">Esquema</th><th>CAGR</th><th>Volatilidad</th>
          <th>Caída máx.</th><th>Sharpe</th><th>VaR 95 % mes</th><th>Peor mes</th>
        </tr></thead>
        <tbody>
          {labels.map(([key, label]) => {
            const m = metrics[key];
            if (!m || typeof m !== "object") return null;
            return (
              <tr key={key} className="border-t border-[var(--border)]">
                <td className="py-1 font-semibold">{label}</td>
                <td>{fmtPct(m.cagrPct)}</td><td>{fmtPct(m.volPct)}</td>
                <td>{fmtPct(m.maxDrawdownPct)}</td><td>{fmtNum(m.sharpe, 2)}</td>
                <td>{m.var95Pct != null ? fmtPct(m.var95Pct) : "—"}</td>
                <td>{m.worstMonthPct != null ? fmtPct(m.worstMonthPct) : "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function Gradient() {
  const qc = useQueryClient();
  const [neighbors, setNeighbors] = useState(20);
  const [clusters, setClusters] = useState(6);
  const [assets, setAssets] = useState(6);
  const [costBps, setCostBps] = useState(10);
  const [batchSize, setBatchSize] = useState(250);
  const [forestMinYears, setForestMinYears] = useState(6);
  const [forestTopN, setForestTopN] = useState(20);
  const [forestCostBps, setForestCostBps] = useState(10);
  const [forestBacktestYears, setForestBacktestYears] = useState(8);
  const [forestBoTrials, setForestBoTrials] = useState(12);
  const gradient = useQuery({ queryKey: ["gradient"], queryFn: () => api.getGradient({}) });
  const universe = useQuery({ queryKey: ["universe"], queryFn: () => api.getUniverseStatus({}) });
  const forest = useQuery({ queryKey: ["forest"], queryFn: () => api.getForest({}) });
  const compute = useMutation({
    mutationFn: (save: boolean) => api.computeGradient({ neighbors, clusters, assets, costBps, save }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["gradient"] }); qc.invalidateQueries({ queryKey: ["state"] }); },
  });
  const refreshUniverse = useMutation({
    mutationFn: () => api.refreshUniverse({}),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["universe"] }),
  });
  const loadPrices = useMutation({
    mutationFn: () => api.loadStockPrices({ batchSize }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["universe"] }),
  });
  const loadFund = useMutation({
    mutationFn: () => api.loadStockFundamentals({ batchSize: 100 }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["universe"] }),
  });
  const forestJob = useQuery({
    queryKey: ["forest-job"],
    queryFn: () => api.getForestJob({}),
    refetchInterval: (query) => {
      const status = query.state.data?.job?.status;
      return status === "queued" || status === "running" || status === "cancelling" ? 1500 : false;
    },
  });
  const startForest = useMutation({
    mutationFn: (save: boolean) => api.startForestJob({ minYears: forestMinYears, topN: forestTopN,
      costBps: forestCostBps, backtestYears: forestBacktestYears, boTrials: forestBoTrials, save }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["forest-job"] }),
  });
  const cancelForest = useMutation({
    mutationFn: () => api.cancelForestJob({ jobId: forestJob.data?.job?.jobId ?? "" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["forest-job"] }),
  });
  const g: GradientResult | null = compute.data?.result ?? gradient.data?.result ?? null;
  const job = forestJob.data?.job ?? null;
  const forestRunning = job?.status === "queued" || job?.status === "running" || job?.status === "cancelling";
  const f: ForestResult | null = job?.status === "completed" ? job.result ?? null : forest.data?.result ?? null;
  const u = universe.data?.status;
  const estimatedFundamentals = u?.fundamentalsBySymbol?.filter((item) => item.publicationEstimated) ?? [];
  const busy = refreshUniverse.isPending || loadPrices.isPending || loadFund.isPending || forestRunning;

  return (
    <section>
      <h1 className="text-2xl font-bold">Global Gradiente ML</h1>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Cuatro pilares de la metodología de José Suárez-Lledó, reconstrucción transparente
        con datos reales: EMF + KNN/clustering, HRP, liquidez por probabilidad y
        Random Forest sobre acciones.
      </p>

      <h2 className="mt-8 text-lg font-bold">Fases 1-3 · EMF, HRP y liquidez</h2>
      <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
        <label>Vecinos<input type="number" min={3} max={60} value={neighbors} className={input}
          onChange={(e) => setNeighbors(Number(e.target.value))} /></label>
        <label>Clusters<input type="number" min={2} max={12} value={clusters} className={input}
          onChange={(e) => setClusters(Number(e.target.value))} /></label>
        <label>Activos<input type="number" min={2} max={15} value={assets} className={input}
          onChange={(e) => setAssets(Number(e.target.value))} /></label>
        <label>Coste (pb)<input type="number" min={0} max={200} value={costBps} className={input}
          onChange={(e) => setCostBps(Number(e.target.value))} /></label>
        <button type="button" className={btn} disabled={compute.isPending}
          onClick={() => compute.mutate(false)}>
          {compute.isPending ? "Calculando…" : "Calcular fases 1-3"}
        </button>
        <button type="button" className={btnPrimary} disabled={compute.isPending}
          onClick={() => compute.mutate(true)}>Calcular y guardar backtest</button>
      </div>
      {compute.error && <p className="mt-2 text-sm text-[var(--coral)]">{String(compute.error)}</p>}
      {!g && !gradient.isPending && (
        <p className="mt-4 text-[var(--dim)]">Aún no hay cálculo guardado. Pulsa «Calcular fases 1-3».</p>
      )}
      {g && (
        <>
          <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className={card}>
              <p className="text-xs font-bold uppercase text-[var(--dim)]">EMF · {g.current.month}</p>
              {g.emfLabels.map((label, i) => (
                <p key={label} className="text-sm">{label}: <b>{fmtNum(g.current.emf[i], 2)}σ</b></p>
              ))}
              <p className="mt-1 text-sm text-[var(--dim)]">Cluster k-means actual: {g.current.cluster}</p>
            </div>
            <div className={card}>
              <p className="text-xs font-bold uppercase text-[var(--dim)]">Activos seleccionados (KNN)</p>
              {g.current.weights.map((w) => (
                <p key={w.symbol} className="text-sm"><b>{w.symbol}</b> HRP {fmtPct(w.hrpPct)} ·
                  con liquidez {fmtPct(w.hrpLiquidityPct)}</p>
              ))}
              <p className="text-sm">BIL (liquidez) {fmtPct(g.current.liquidityWeightPct)}</p>
            </div>
            <div className={card}>
              <p className="text-xs font-bold uppercase text-[var(--dim)]">Liquidez por probabilidad</p>
              <p className="text-xl font-bold">P(SPY&gt;0) {fmtPct(g.current.liquidity.probPct)}</p>
              <p className="text-sm text-[var(--dim)]">Invertido {fmtPct(g.current.liquidity.investedPct)} ·
                AUC histórico {fmtNum(g.liquidityQuality.auc, 2)} ·
                Brier {fmtNum(g.liquidityQuality.brier, 3)} (base {fmtNum(g.liquidityQuality.brierBase, 3)})</p>
              <p className="text-sm">Peor mes backtest {fmtPct(g.backtest.worstMonthObjective.worstMonthPct)} ·
                objetivo ≤18 % {g.backtest.worstMonthObjective.limit18Met ? "cumplido en esta historia" : "no cumplido"}</p>
            </div>
            <div className={card}>
              <p className="text-xs font-bold uppercase text-[var(--dim)]">Riesgo ex-ante HRP</p>
              <p className="text-sm">Volatilidad {fmtPct(g.current.exAnte.hrp?.volPct)} ·
                VaR 95 % {fmtPct(g.current.exAnte.hrp?.var95HistPct)} ·
                peor mes ventana {fmtPct(g.current.exAnte.hrp?.worstMonthPct)}</p>
              <p className="text-sm text-[var(--dim)]">Equiponderado: vol {fmtPct(g.current.exAnte.equal?.volPct)} ·
                VaR {fmtPct(g.current.exAnte.equal?.var95HistPct)}</p>
              <p className="text-sm">Orden cuasi-diagonal: {g.current.hrpOrder.join(" → ")}</p>
            </div>
          </div>

          <h3 className="mt-6 font-bold">Meses históricos similares (KNN)</h3>
          <p className="text-sm text-[var(--dim)]">
            {g.current.neighbors.map((n) => `${n.month} (d=${fmtNum(n.distance, 2)})`).join(" · ")}
          </p>
          <h3 className="mt-6 font-bold">Backtest mensual walk-forward con costes</h3>
          <div className="mt-2 h-72 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-2">
            <ResponsiveContainer>
              <LineChart data={g.backtest.curve}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="date" minTickGap={60} />
                <YAxis domain={["auto", "auto"]} />
                <Tooltip /><Legend />
                <Line type="monotone" dataKey="hrpLiquidity" name="HRP + liquidez" stroke="#2f9e6e" dot={false} strokeWidth={2} />
                <Line type="monotone" dataKey="hrp" name="HRP" stroke="#2a7fbf" dot={false} />
                <Line type="monotone" dataKey="equal" name="Equiponderado" stroke="#e08a00" dot={false} />
                <Line type="monotone" dataKey="spy" name="SPY" stroke="#d9534f" dot={false} />
                <Line type="monotone" dataKey="balanced6040" name="60/40" stroke="#7b5ea7" dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-3">
            <MetricsTable metrics={g.backtest.metrics} labels={[
              ["equal", "Equiponderado"], ["invVol", "Inversa volatilidad"],
              ["hrp", "HRP"], ["hrpLiquidity", "HRP + liquidez"],
              ["spy", "SPY"], ["balanced6040", "60/40"],
            ]} />
          </div>
          <p className="mt-3 text-xs leading-relaxed text-[var(--dim)]">{g.methodology}</p>
        </>
      )}

      <h2 className="mt-10 text-lg font-bold">Fase 4 · Random Forest sobre acciones</h2>
      <p className="text-sm text-[var(--dim)]">
        Universo: S&amp;P 500, Russell 3000, Nasdaq 100, EuroStoxx 50,
        STOXX Europe 600, Ibex 35 y emergentes, deduplicado. Carga por lotes reanudable:
        constituyentes, precios mensuales y ratios point-in-time: SEC EDGAR en EE. UU. y ESEF/XBRL desde OAM/AFM o SEC para emisores extranjeros. Si las API gratuitas no bastan, se descargan y analizan paquetes oficiales XHTML/iXBRL; FMP/EODHD solo se usan si la cuenta tiene acceso.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
        <button type="button" className={btn} disabled={busy} onClick={() => refreshUniverse.mutate()}>
          {refreshUniverse.isPending ? "Descargando constituyentes…" : "1. Descargar constituyentes"}
        </button>
        <label>Lote<input type="number" min={10} max={1000} value={batchSize} className={input}
          onChange={(e) => setBatchSize(Number(e.target.value))} /></label>
        <button type="button" className={btn} disabled={busy} onClick={() => loadPrices.mutate()}>
          {loadPrices.isPending ? "Cargando precios…" : "2. Cargar lote de precios"}
        </button>
        <button type="button" className={btn} disabled={busy} onClick={() => loadFund.mutate()}>
          {loadFund.isPending ? "Cargando fundamentales…" : "3. Cargar lote de fundamentales"}
        </button>
        <button type="button" className={btn} disabled={(startForest.isPending || forestRunning)}
          onClick={() => startForest.mutate(false)}>
          {(startForest.isPending || forestRunning) ? "Entrenando…" : "4. Entrenar Random Forest"}
        </button>
        <button type="button" className={btnPrimary} disabled={(startForest.isPending || forestRunning)}
          onClick={() => startForest.mutate(true)}>Entrenar y guardar</button>
      </div>
      {forestRunning && (
        <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
          <p role="status">{job?.progress?.message ?? "Entrenamiento en curso"} · ejercicio {job?.progress?.year ?? "—"} · {job?.progress?.completedYears ?? 0}/{job?.progress?.totalYears ?? "—"} años completados.</p>
          <button type="button" className={btn} disabled={cancelForest.isPending || job?.status === "cancelling"}
            onClick={() => cancelForest.mutate()}>
            {job?.status === "cancelling" || cancelForest.isPending ? "Solicitando cancelación…" : "Cancelar entrenamiento"}
          </button>
        </div>
      )}
      {job?.status === "failed" && <p className="mt-2 text-sm text-[var(--coral)]">Falló el trabajo de entrenamiento: {job.error}</p>}
      {job?.status === "cancelled" && <p className="mt-2 text-sm text-[var(--dim)]">Entrenamiento cancelado. El último modelo completado se conserva.</p>}
      {job?.status === "interrupted" && <p className="mt-2 text-sm text-[var(--coral)]">El servidor se reinició durante el entrenamiento; inicia un nuevo trabajo.</p>}
      <div className="mt-3 flex flex-wrap items-end gap-3 text-sm">
        <label>Años mínimos de histórico<input type="number" min={3} max={12} value={forestMinYears} className={input}
          onChange={(e) => setForestMinYears(Number(e.target.value))} /></label>
        <label>Top N cartera<input type="number" min={5} max={50} value={forestTopN} className={input}
          onChange={(e) => setForestTopN(Number(e.target.value))} /></label>
        <label>Coste (pb)<input type="number" min={0} max={200} value={forestCostBps} className={input}
          onChange={(e) => setForestCostBps(Number(e.target.value))} /></label>
        <label>Años de backtest<input type="number" min={2} max={15} value={forestBacktestYears} className={input}
          onChange={(e) => setForestBacktestYears(Number(e.target.value))} /></label>
        <label>Pruebas BO<input type="number" min={4} max={30} value={forestBoTrials} className={input}
          onChange={(e) => setForestBoTrials(Number(e.target.value))} /></label>
      </div>
      <p className="mt-2 text-xs text-[var(--dim)]">
        El entrenamiento se ejecuta como trabajo de fondo persistido. La interfaz consulta su progreso y permite solicitar cancelación entre etapas de entrenamiento y evaluación.
      </p>
      {(refreshUniverse.error || loadPrices.error || loadFund.error || startForest.error) && (
        <p className="mt-2 text-sm text-[var(--coral)]">
          {String(refreshUniverse.error ?? loadPrices.error ?? loadFund.error ?? startForest.error)}
        </p>
      )}
      {loadPrices.data?.progress && (
        <p className="mt-2 text-xs text-[var(--dim)]">
          Precios del lote: {String(loadPrices.data.progress.ok ?? 0)} correctos · Yahoo {String(loadPrices.data.progress.yahooOk ?? 0)} · Stooq CSV {String(loadPrices.data.progress.stooqOk ?? 0)} · fallidos {String(loadPrices.data.progress.failed ?? 0)} · aplazados por backoff {String(loadPrices.data.progress.deferred ?? 0)}.
          {loadPrices.data.progress.nextRetryAt ? " Próximo reintento: " + String(loadPrices.data.progress.nextRetryAt) : ""}
        </p>
      )}
      {loadFund.data?.progress && (
        <div className="mt-2 text-xs text-[var(--dim)]">
          Fuentes de fundamentales en el último lote: {JSON.stringify(loadFund.data.progress.sources ?? {})}.
          Datos sin fecha exacta de publicación: {String(loadFund.data.progress.estimatedPublicationDates ?? 0)}.
          Reintentos aplazados: {String(loadFund.data.progress.deferred ?? 0)}.
          En fechas estimadas se aplica un retardo conservador anti-look-ahead.
          {Array.isArray(loadFund.data.progress.errors) && loadFund.data.progress.errors.length > 0
            ? <p className="mt-1 text-[var(--coral)]">Primeros errores: {(loadFund.data.progress.errors as {symbol:string;error:string}[]).slice(0,5).map((e) => e.symbol + ": " + e.error).join(" · ")}</p>
            : null}
        </div>
      )}
      {u && (
        <div className={`mt-4 ${card}`}>
          <p className="text-sm">
            Universo deduplicado: <b>{u.total}</b> acciones · con precios mensuales:{" "}
            <b>{u.withPrices}</b> · con fundamentales: <b>{u.withFundamentals}</b>
          </p>
          <p className="mt-1 text-xs text-[var(--dim)]">
            Reintentos persistidos: {u.retrySummary?.prices.length ?? 0} precios y {u.retrySummary?.fundamentals.length ?? 0} fundamentales aplazados por backoff.
            Los errores se conservan con fecha del siguiente intento.
          </p>
          <div className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
            {Object.entries(u.byIndex).map(([label, v]) => {
              const coverage = u.meta?.coverage?.[label];
              return (
                <div key={label} className="border-t border-[var(--border)] pt-2">
                  <p><b>{label}</b>: {v.withPrices}/{v.total} precios ({v.total ? fmtPct(v.withPrices / v.total * 100) : "—"}) · {v.withFundamentals}/{v.total} fundamentales · fuente de constituyentes: {coverage?.provider ?? coverage?.source ?? "—"}</p>
                  <p className="text-xs text-[var(--dim)]">
                    Fecha de corte: {coverage?.cutoffDate ?? "no informada"} · publicación: {coverage?.publicationDate ?? "no informada"} · retardo: {coverage?.delayDays == null ? "no calculable" : coverage.delayDays + " días (" + (coverage.delayBasis === "publication" ? "desde publicación" : coverage.delayBasis === "cutoff" ? "desde corte" : "origen desconocido") + ")"}
                  </p>
                  {coverage?.cacheUsed ? (
                    <p className="text-xs text-[var(--amber)]">
                      Caché local activa · guardada {coverage.cacheSavedAt ?? "sin fecha"} · antigüedad {coverage.cacheAgeDays == null ? "no calculable" : coverage.cacheAgeDays + " días"}.
                    </p>
                  ) : null}
                  {coverage?.fallbackError ? (
                    <p className="text-xs text-[var(--coral)]">Fallo del proveedor que activó la caché: {coverage.fallbackError}</p>
                  ) : coverage?.error ? <p className="text-xs text-[var(--coral)]">{coverage.error}</p> : null}
                </div>
              );
            })}
          </div>
          <p className="mt-3 text-xs text-[var(--dim)]">
            Precios: Yahoo Finance es la fuente primaria; ante fallo se consulta la descarga CSV pública de Stooq con conversión explícita de sufijos por mercado (L→UK, DE→Alemania, PA→Francia, MC→España, etc.). No se fuerza un ticker europeo a la bolsa estadounidense. Los fallos se conservan con backoff exponencial persistente (15 minutos hasta 7 días) y se muestran como pendientes; no se reintentan en cada lote. Stooq puede no disponer de todos los símbolos ni de todo el histórico. Para emergentes, el universo procede del workbook público de holdings EEM/iShares y mantiene la limitación de composición actual/sesgo de supervivencia. En fundamentales, el orden es ESEF/OAM, SEC para emisores extranjeros con filing SEC y proveedores opcionales solo si están contratados. Los informes oficiales se descargan y se parsean como XHTML/iXBRL; no se fabrican ratios si faltan hechos. Los errores y siguientes reintentos quedan persistidos.
          </p>
          <div className="mt-2 border-t border-[var(--border)] pt-2 text-xs">
            <p>Empresas con fundamentales: <b>{u.fundamentalsBySymbol?.length ?? u.withFundamentals}</b> · con fecha de publicación estimada: <b>{estimatedFundamentals.length}</b>.</p>
            {estimatedFundamentals.length > 0 && (
              <p className="mt-1 text-[var(--dim)]">
                Fechas estimadas por empresa (ticker · fuente): {estimatedFundamentals.slice(0, 20).map((item) => item.symbol + " · " + item.source + " · desde " + (item.estimatedAvailableFrom ?? "fecha no disponible")).join("; ")}
                {estimatedFundamentals.length > 20 ? " … y " + (estimatedFundamentals.length - 20) + " más" : ""}
              </p>
            )}
          </div>
        </div>
      )}
      {f && (
        <>
          <div className="mt-5 grid gap-3 sm:grid-cols-3">
            <div className={card}>
              <p className="text-xs font-bold uppercase text-[var(--dim)]">Calidad fuera de muestra</p>
              <p className="text-sm">AUC {fmtNum(f.quality.auc, 3)} · acierto {fmtPct(f.quality.accuracyPct)} ·
                Brier {fmtNum(f.quality.brier, 3)} (base {fmtNum(f.quality.brierBase, 3)}) ·
                {f.quality.oosSamples.toLocaleString("es-ES")} predicciones</p>
            </div>
            <div className={card}>
              <p className="text-xs font-bold uppercase text-[var(--dim)]">Hiperparámetros (BO GP-EI)</p>
              <p className="text-sm">Profundidad {f.hyper.depth} · mtry {f.hyper.mtry} ·
                hoja mínima {f.hyper.minLeaf} · muestra {fmtPct(f.hyper.sampleFrac * 100, 0)}</p>
            </div>
            <div className={card}>
              <p className="text-xs font-bold uppercase text-[var(--dim)]">Variables más importantes</p>
              <p className="text-sm">{f.featureImportance.slice(0, 5)
                .map((x) => `${x.label} ${fmtPct(x.importancePct)}`).join(" · ")}</p>
            </div>
          </div>
          <h3 className="mt-6 font-bold">Ranking actual top-50 por probabilidad de retorno positivo</h3>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-[var(--dim)]">
                <th className="py-1">#</th><th>Ticker</th><th>Empresa</th>
                <th>Índices</th><th>Sector</th><th>Probabilidad</th>
              </tr></thead>
              <tbody>
                {f.ranking.map((r, i) => (
                  <tr key={r.symbol} className="border-t border-[var(--border)]">
                    <td className="py-1">{i + 1}</td>
                    <td className="font-semibold">{r.symbol}</td>
                    <td>{r.name}</td>
                    <td>{r.indices.join(", ")}</td>
                    <td>{r.sector}</td>
                    <td>{fmtPct(r.probPct)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h3 className="mt-6 font-bold">Backtest top-20 mensual con costes</h3>
          <div className="mt-2 h-72 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-2">
            <ResponsiveContainer>
              <LineChart data={f.backtest.curve}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="date" minTickGap={40} />
                <YAxis domain={["auto", "auto"]} />
                <Tooltip /><Legend />
                <Line type="monotone" dataKey="equity" name="Random Forest top-20" stroke="#2f9e6e" dot={false} strokeWidth={2} />
                <Line type="monotone" dataKey="spy" name="SPY" stroke="#d9534f" dot={false} />
                <Line type="monotone" dataKey="balanced6040" name="60/40" stroke="#7b5ea7" dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-3">
            <MetricsTable metrics={f.backtest.metrics} labels={[
              ["strategy", "Random Forest"], ["spy", "SPY"], ["balanced6040", "60/40"],
            ]} />
          </div>
          <ul className="mt-3 list-disc pl-5 text-xs leading-relaxed text-[var(--dim)]">
            {f.limitations.map((l) => <li key={l}>{l}</li>)}
          </ul>
        </>
      )}
    </section>
  );
}
