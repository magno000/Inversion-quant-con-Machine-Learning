import {
  Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer,
  Tooltip, XAxis, YAxis,
} from "recharts";
import { AlertTriangle, ArrowRight, ExternalLink } from "lucide-react";
import { fmtNum } from "./lib";

const VIDEOS = [
  {
    id: "faggqHUlN1U",
    title: "Metodología & Estrategia del Global Gradient (21-05-2021) · José Suárez-Lledó",
    note: "La fuente prioritaria que señalaste: resumen ejecutivo (0:00), estrategias y funcionamiento (10:00), cómo interpretar las pruebas de la estrategia (34:00), resultados reales del primer año y medio (41:00) y preguntas habituales (01:01:00). La propia descripción advierte de que el vídeo es antiguo y parte de la filosofía sigue vigente.",
    primary: true,
  },
  {
    id: "lSu8Al2q2fA",
    title: "Capítulo 8: Charlando con… José Suárez-Lledó",
    note: "Entrevista complementaria: trayectoria (Reserva Federal, Moody's, CaixaBank), eliminar el sesgo psicológico, asignación de liquidez, importancia de un buen backtest y la bibliografía que alimenta la biblioteca del laboratorio.",
    primary: false,
  },
  {
    id: "JUll8whhKMM",
    title: "Cómo opera Global Gradient · entrevista Momentum (Andorra)",
    note: "Entrevista complementaria grabada en el evento Momentum de Andorra sobre los inicios de José y el método operativo del fondo quant.",
    primary: false,
  },
];

// Lectura histórica de la presentación adjunta (22-09-2026). Ejemplo fechado,
// no dato actual.
const COMPOSITES = [
  { name: "Crecimiento", value: 0.33, note: "sobre su mediana de 20 años, subiendo" },
  { name: "Inflación", value: 0.30, note: "sobre la mediana, subiendo" },
  { name: "Política", value: 1.61, note: "restrictiva: tipos reales y prima a plazo" },
  { name: "Liquidez", value: 0.08, note: "neutral" },
  { name: "Riesgo", value: -0.86, note: "risk-on: vol y diferenciales comprimidos" },
];

const REGIME_RETURNS = [
  { asset: "EM ex-China *", regime: 13.4, all: 4.8 },
  { asset: "Momentum EE. UU. *", regime: 12.7, all: 7.4 },
  { asset: "REITs EE. UU. *", regime: 9.7, all: 3.5 },
  { asset: "Nasdaq ●", regime: 9.0, all: 4.1 },
  { asset: "Plata *", regime: 8.2, all: 4.0 },
  { asset: "Russell 2000 ●", regime: 7.7, all: 4.0 },
  { asset: "Growth EE. UU. *", regime: 7.6, all: 5.8 },
  { asset: "Energía", regime: 7.5, all: 4.0 },
  { asset: "S&P 500 ●", regime: 7.3, all: 4.0 },
  { asset: "Value EE. UU. *", regime: 7.1, all: 4.6 },
  { asset: "China *", regime: 5.7, all: 1.3 },
  { asset: "Europa amplia *", regime: 5.4, all: 3.2 },
];

const STATES = [
  { name: "Inflacionario, π subiendo", growth: -0.09, inflation: 0.90, stay: "91 %", duration: "11,4 m", share: "21 %" },
  { name: "Bache, enfriándose", growth: -0.87, inflation: 0.31, stay: "92 %", duration: "13,0 m", share: "22 %" },
  { name: "Tendencia, inflación (lectura 22-09-2026)", growth: -0.05, inflation: -0.18, stay: "90 %", duration: "9,6 m", share: "16 %" },
  { name: "Desinflacionario, estable", growth: 0.05, inflation: -0.79, stay: "96 %", duration: "22,9 m", share: "21 %" },
  { name: "Anormal: adverso", growth: -2.93, inflation: 0.26, stay: "86 %", duration: "7,2 m", share: "18 %" },
  { name: "Anormal: auge", growth: 1.40, inflation: 3.17, stay: "86 %", duration: "7,2 m", share: "2 %" },
];

const RISK_BY_STATE = [
  { state: "Tendencia, calentándose", vol: "12,0 %", drawdown: "−4,0 %", tail: "2 %", corr: "−0,30" },
  { state: "Inflacionario, π subiendo", vol: "12,4 %", drawdown: "−4,4 %", tail: "0 %", corr: "−0,36" },
  { state: "Desinflacionario, estable", vol: "13,4 %", drawdown: "−4,1 %", tail: "3 %", corr: "−0,38" },
  { state: "Bache, enfriándose", vol: "13,0 %", drawdown: "−8,0 %", tail: "10 %", corr: "+0,01" },
  { state: "Anormal: adverso", vol: "22,3 %", drawdown: "−12,7 %", tail: "26 %", corr: "+0,14" },
  { state: "Incondicional", vol: "15,1 %", drawdown: "−6,7 %", tail: "8 %", corr: "−0,10" },
];

export function Methodology() {
  return (
    <div className="space-y-10">
      <section>
        <p className="mono text-xs uppercase tracking-widest text-[var(--dim)]">Metodología y fuentes</p>
        <h2 className="mt-1 text-3xl font-extrabold leading-tight">La filosofía detrás del laboratorio</h2>
        <div className="mt-4 grid gap-3 md:grid-cols-3">
          {[
            ["Reglas contra el sesgo", "El argumento central de José Suárez-Lledó: el trading cuantitativo elimina el sesgo psicológico de la decisión. La regla se escribe antes, se prueba y se ejecuta igual en euforia y en pánico."],
            ["La liquidez es una posición", "Asignar liquidez no es «estar fuera»: es una decisión de cartera con su coste de oportunidad y su valor como munición. En el laboratorio, el resto no invertido va explícitamente al activo de liquidez."],
            ["Un backtest que pueda mentir menos", "Point-in-time, walk-forward, fuera de muestra y corrección por solapamiento. Un backtest sin esas defensas es una historia que te cuentas a ti mismo."],
          ].map(([title, body]) => (
            <article key={title} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
              <h3 className="font-bold">{title}</h3>
              <p className="mt-1 text-sm text-[var(--dim)]">{body}</p>
            </article>
          ))}
        </div>
      </section>

      <section aria-label="Vídeos de referencia">
        <h3 className="text-xl font-bold">Vídeos de referencia</h3>
        <div className="mt-3 grid gap-4 lg:grid-cols-2">
          {VIDEOS.map((v) => (
            <article
              key={v.id}
              className={`overflow-hidden rounded-[var(--radius)] border bg-[var(--surface)] ${v.primary ? "border-[var(--accent)] lg:col-span-2" : "border-[var(--border)]"}`}
            >
              <div className="relative aspect-video w-full bg-[var(--surface2)]">
                <iframe
                  title={v.title}
                  src={`https://www.youtube.com/embed/${v.id}`}
                  sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
                  referrerPolicy="no-referrer"
                  loading="lazy"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                  className="absolute inset-0 h-full w-full border-0"
                />
              </div>
              <div className="p-4">
                {v.primary && (
                  <span className="mono text-xs font-bold uppercase tracking-widest text-[var(--accent)]">
                    Fuente prioritaria
                  </span>
                )}
                <h4 className="mt-1 font-bold">{v.title}</h4>
                <p className="mt-1 text-sm text-[var(--dim)]">{v.note}</p>
                <a
                  href={`https://www.youtube.com/watch?v=${v.id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-[var(--accent)] underline-offset-2 hover:underline"
                >
                  Ver en YouTube <ExternalLink size={14} />
                </a>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section aria-label="Macro Monitor: ejemplo histórico fechado">
        <div className="flex items-start gap-3 rounded-[var(--radius)] border border-[var(--amber)] bg-[var(--surface)] p-4">
          <AlertTriangle size={20} className="mt-0.5 shrink-0 text-[var(--amber)]" />
          <p className="text-sm">
            <strong>Ejemplo histórico, no lectura actual.</strong> Todo lo de esta sección
            procede de la presentación <em>Macro Monitor</em> (Global Gradient – Bissan
            WM, Andorra Momentum Financial Forum) con <strong>lectura a 22 de septiembre de
            2026, tras el FOMC</strong>. Sirve para entender el método; no describe el mercado
            de hoy ni es una recomendación.
          </p>
        </div>

        <h3 className="mt-6 text-xl font-bold">De 120 series macro a una pregunta al día</h3>
        <p className="mt-1 max-w-3xl text-sm text-[var(--dim)]">
          El monitor combina 120 series macro (FRED, CBOE, Fed de Atlanta) y 36 instrumentos
          de mercado en cinco compuestos —crecimiento, inflación, política, liquidez y
          riesgo—, cada uno media de sub-bloques para que ningún bloque (encuestas frente a
          nóminas, IPC frente a salarios) se imponga a los demás. Los z-scores son robustos
          (mediana/MAD, 120 meses) y se recentran en la mediana de 20 años: cero es un mes
          típico y ±1, aproximadamente una desviación típica.
        </p>
        <div className="mt-4 space-y-3">
          {COMPOSITES.map((c) => (
            <div key={c.name} className="grid grid-cols-[110px_1fr] items-center gap-3 sm:grid-cols-[140px_1fr_220px]">
              <span className="font-semibold">{c.name}</span>
              <div className="relative h-5 rounded bg-[var(--surface2)]" aria-label={`${c.name}: ${c.value} sigma`}>
                <div className="absolute left-1/2 top-0 h-full w-px bg-[var(--dim)]" />
                <div
                  className="absolute top-1 h-3 rounded"
                  style={{
                    left: c.value >= 0 ? "50%" : `${50 + (c.value / 2) * 50}%`,
                    width: `${(Math.abs(c.value) / 2) * 50}%`,
                    background: c.name === "Riesgo"
                      ? (c.value < 0 ? "var(--accent)" : "var(--coral)")
                      : "var(--amber)",
                  }}
                />
              </div>
              <span className="mono col-span-2 text-xs text-[var(--dim)] sm:col-span-1">
                {c.value > 0 ? "+" : ""}{fmtNum(c.value)}σ · {c.note}
              </span>
            </div>
          ))}
        </div>
        <p className="mt-2 text-xs text-[var(--dim)]">
          Convención de signos de la presentación: política + = más restrictiva, liquidez + =
          más holgada, riesgo + = más estrés. Lectura del 22-09-2026: régimen «Tendencia,
          calentándose» con 99 % de probabilidad, política restrictiva (+1,61σ) frente a
          mercado risk-on y estrés 0 %: esa brecha era la tensión del régimen.
        </p>
      </section>

      <section aria-label="Motor de regímenes HMM en dos etapas">
        <h3 className="text-xl font-bold">El motor de regímenes: HMM en dos etapas</h3>
        <p className="mt-1 max-w-3xl text-sm text-[var(--dim)]">
          Magnitud y dirección son preguntas distintas, así que reciben modelos distintos.
          Entradas: nivel y momentum de 6 meses de crecimiento e inflación.
        </p>
        <div className="mt-4 flex flex-col items-stretch gap-2 md:flex-row md:items-center">
          {[
            ["4 entradas", "Nivel + momentum 6m de crecimiento e inflación"],
            ["Etapa 1 · HMM 2 estados", "Magnitud: ¿mes anormal o típico?"],
            ["Etapa 2 · HMM 4 estados", "Dirección, solo meses típicos"],
            ["6 etiquetas", "Probabilidades filtradas y P(permanecer)"],
          ].map(([title, body], i, arr) => (
            <div key={title} className="flex flex-col items-stretch gap-2 md:flex-1 md:flex-row md:items-center">
              <article className="flex-1 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 text-center">
                <h4 className="font-bold">{title}</h4>
                <p className="mt-1 text-sm text-[var(--dim)]">{body}</p>
              </article>
              {i < arr.length - 1 && (
                <ArrowRight size={18} className="mx-auto shrink-0 rotate-90 text-[var(--accent)] md:rotate-0" aria-hidden />
              )}
            </div>
          ))}
        </div>
        <p className="mt-3 text-sm text-[var(--dim)]">
          Los meses anormales fueron 66 de 321 (20,6 %): 59 adversos y 7 de auge. K se eligió
          por verosimilitud fuera de muestra e interpretabilidad, <strong>nunca por los
          retornos</strong>. En la lectura de septiembre de 2026, la persistencia era 88 % a
          un mes, 72 % a tres y 54 % a seis, con salidas simétricas: el modelo no tenía visión
          direccional sobre la inflación, solo sobre la persistencia.
        </p>
        <div className="mt-4 overflow-x-auto rounded-[var(--radius)] border border-[var(--border)]">
          <table className="w-full text-sm">
            <thead className="bg-[var(--surface2)] text-left text-xs uppercase tracking-wide text-[var(--dim)]">
              <tr>
                <th className="px-3 py-2 font-semibold">Estado (centro aprendido)</th>
                <th className="px-3 py-2 text-right font-semibold">Nivel crec.</th>
                <th className="px-3 py-2 text-right font-semibold">Nivel infl.</th>
                <th className="px-3 py-2 text-right font-semibold">P(permanecer)</th>
                <th className="hidden px-3 py-2 text-right font-semibold sm:table-cell">Permanencia media</th>
                <th className="hidden px-3 py-2 text-right font-semibold sm:table-cell">Cuota</th>
              </tr>
            </thead>
            <tbody className="mono">
              {STATES.map((s) => (
                <tr key={s.name} className="border-t border-[var(--border)] bg-[var(--surface)]">
                  <td className="px-3 py-2 font-sans font-medium">{s.name}</td>
                  <td className="px-3 py-2 text-right">{fmtNum(s.growth)}</td>
                  <td className="px-3 py-2 text-right">{fmtNum(s.inflation)}</td>
                  <td className="px-3 py-2 text-right">{s.stay}</td>
                  <td className="hidden px-3 py-2 text-right sm:table-cell">{s.duration}</td>
                  <td className="hidden px-3 py-2 text-right sm:table-cell">{s.share}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-[var(--dim)]">
          «Tendencia, inflación» es un estado de momentum: su centro de nivel está cerca de
          cero; lo que lo define es un crecimiento que sube deprisa (+1,32σ a 6 meses en su
          centro).
        </p>
      </section>

      <section aria-label="Tres reglas de validación">
        <h3 className="text-xl font-bold">Tres reglas que cumple cada número</h3>
        <div className="mt-3 grid gap-3 md:grid-cols-3">
          {[
            ["1 · Point-in-time", "El panel solo usa lo publicado hasta cada fecha: 71 de 129 series se desplazan por su retardo de publicación. El historial de regímenes es la senda walk-forward almacenada, nunca re-etiquetada con los parámetros de hoy."],
            ["2 · Corregido por solapamiento", "Los retornos a 3 y 6 meses se solapan. Cada t, p-valor y celda se calcula sobre observaciones independientes (block bootstrap, n efectivo)."],
            ["3 · Fuera de muestra o no cuenta", "Las probabilidades de régimen son walk-forward. Las expectativas por activo se ajustan hacia la media de largo plazo según su historial fuera de muestra."],
          ].map(([title, body]) => (
            <article key={title} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
              <h4 className="font-bold text-[var(--accent)]">{title}</h4>
              <p className="mt-1 text-sm text-[var(--dim)]">{body}</p>
            </article>
          ))}
        </div>
        <p className="mt-3 text-sm text-[var(--dim)]">
          Estas tres reglas son el checklist del diario de experimentos del laboratorio,
          ampliado con costes, pruebas múltiples, sobrecontrol y lectura por regímenes.
        </p>
      </section>

      <section aria-label="Historia condicional por régimen">
        <h3 className="text-xl font-bold">Qué hicieron los activos en ese régimen (historia condicional)</h3>
        <p className="mt-1 max-w-3xl text-sm text-[var(--dim)]">
          Retorno medio a 6 meses en «Tendencia, inflación» frente al mismo activo en todos
          los meses, según la presentación (● significativo tras block bootstrap; * menos de
          8 ventanas independientes). Las barras más largas no son las significativas: historias
          cortas o intervalos anchos. Historia condicional, no previsión.
        </p>
        <div className="mt-3 h-80 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-2">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={REGIME_RETURNS} layout="vertical" margin={{ top: 6, right: 16, bottom: 4, left: 8 }}>
              <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" />
              <XAxis type="number" tick={{ fontSize: 11, fill: "var(--dim)" }} tickFormatter={(v: number) => `${v} %`} />
              <YAxis type="category" dataKey="asset" tick={{ fontSize: 11, fill: "var(--text)" }} width={128} />
              <Tooltip
                contentStyle={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, fontSize: 12 }}
                formatter={(v: unknown, name: string) => [`${fmtNum(Number(v))} %`, name]}
              />
              <ReferenceLine x={0} stroke="var(--dim)" />
              <Bar dataKey="regime" name="En el régimen (6m)" fill="var(--accent)" radius={[0, 4, 4, 0]} />
              <Bar dataKey="all" name="Todos los meses (6m)" radius={[0, 4, 4, 0]}>
                {REGIME_RETURNS.map((r) => (
                  <Cell key={r.asset} fill="var(--dim)" fillOpacity={0.55} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
        <div className="mt-4 overflow-x-auto rounded-[var(--radius)] border border-[var(--border)]">
          <table className="w-full text-sm">
            <thead className="bg-[var(--surface2)] text-left text-xs uppercase tracking-wide text-[var(--dim)]">
              <tr>
                <th className="px-3 py-2 font-semibold">S&P 500, 6 meses siguientes</th>
                <th className="px-3 py-2 text-right font-semibold">Volatilidad</th>
                <th className="px-3 py-2 text-right font-semibold">Caída máxima media</th>
                <th className="px-3 py-2 text-right font-semibold">P(&lt; −10 %)</th>
                <th className="hidden px-3 py-2 text-right font-semibold sm:table-cell">Corr. bolsa-bonos</th>
              </tr>
            </thead>
            <tbody className="mono">
              {RISK_BY_STATE.map((r) => (
                <tr key={r.state} className="border-t border-[var(--border)] bg-[var(--surface)]">
                  <td className="px-3 py-2 font-sans font-medium">{r.state}</td>
                  <td className="px-3 py-2 text-right">{r.vol}</td>
                  <td className="px-3 py-2 text-right">{r.drawdown}</td>
                  <td className="px-3 py-2 text-right">{r.tail}</td>
                  <td className="hidden px-3 py-2 text-right sm:table-cell">{r.corr}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-sm text-[var(--dim)]">
          Lección de la presentación: los regímenes cambian sobre todo el riesgo que se asume,
          no tanto el ranking de activos. En el estado adverso la volatilidad casi se duplica,
          la caída se triplica y la cobertura de los bonos desaparece: el tamaño de las
          posiciones y la mezcla bolsa/bonos se mueven con el estado.
        </p>
      </section>

      <section aria-label="Drivers, sobrecontrol y análogos">
        <h3 className="text-xl font-bold">Drivers, sobrecontrol y análogos</h3>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          {[
            ["La trampa del sobrecontrol", "Añadir VIX y diferencial de crédito eleva la varianza explicada del S&P del 31 % al 69 %, pero el VIX es el retorno de la bolsa medido en otras unidades: una consecuencia, no una causa. Condicionar en él contamina el resto de betas. Método de la presentación: retornos sobre innovaciones de drivers, cuotas Shapley, t HAC y random forest con validación cruzada purgada como contraste."],
            ["Co-movimiento no es predicción", "Breakevens y cobre se mueven con el S&P en la misma semana; ninguno ayuda a predecirlo. De 224 tests semanales de adelanto-retardo, seis sobrevivieron a control de falsos descubrimientos y cinco iban en sentido contrario. Lo que sobrevive está a horizontes más largos, tras un movimiento de tipos."],
            ["Tres lentes sobre la Fed", "Postura (meses laxa/neutral/restrictiva), decisión (el mes del FOMC, descontada o sorpresa) y persistencia (los 24 meses pasados más parecidos a hoy). Cada lente responde a una pregunta distinta con distinta cantidad de evidencia; la de análogos era la única con apoyo fuera de muestra (IC 0,09, acierto 65 % frente a 63 % incondicional)."],
            ["Sin precedente: vecinos, no etiquetas", "Ningún mes desde 2000 combinó aquel régimen con política restrictiva. Las etiquetas discretas crean el hueco; las mismas series continuas encuentran vecinos. Y la discrepancia entre lentes (análogos decían metales; el último año, energía) es la posición que hay que dimensionar con cuidado, no ignorar."],
          ].map(([title, body]) => (
            <article key={title} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
              <h4 className="font-bold">{title}</h4>
              <p className="mt-1 text-sm text-[var(--dim)]">{body}</p>
            </article>
          ))}
        </div>
      </section>

      <section aria-label="Aviso">
        <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 text-sm text-[var(--dim)]">
          <h3 className="font-bold text-[var(--text)]">Aviso importante</h3>
          <p className="mt-1">
            Este espacio es una herramienta de estudio e investigación. No es asesoramiento
            financiero personalizado ni una recomendación de compra o venta. Las señales del
            panel y los pesos del laboratorio son salidas mecánicas de reglas que tú defines;
            las cifras de la presentación son historia condicional fechada el 22-09-2026; y
            la rentabilidad pasada —real o simulada en un backtest— no garantiza resultados
            futuros. Antes de invertir, valora tu situación, tus objetivos y tu tolerancia al
            riesgo, y considera asesoramiento profesional regulado.
          </p>
        </div>
      </section>
    </div>
  );
}
