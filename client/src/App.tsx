import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BookOpenText, BrainCircuit, FlaskConical, Gauge, LineChart } from "lucide-react";
import { api } from "./api";
import { Panel } from "./Panel";
import { Lab } from "./Lab";
import { Methodology } from "./Methodology";
import { Macro } from "./Macro";
import { Gradient } from "./Gradient";

type View = "panel" | "macro" | "gradient" | "laboratorio" | "metodologia";

const VIEWS: { id: View; label: string; icon: typeof Gauge }[] = [
  { id: "panel", label: "Panel de seguimiento", icon: Gauge },
  { id: "macro", label: "Macro Monitor", icon: LineChart },
  { id: "gradient", label: "Global Gradiente ML", icon: BrainCircuit },
  { id: "laboratorio", label: "Laboratorio quant", icon: FlaskConical },
  { id: "metodologia", label: "Metodología y fuentes", icon: BookOpenText },
];

export function App() {
  const [view, setView] = useState<View>("panel");
  const state = useQuery({
    queryKey: ["state"],
    queryFn: () => api.getState({}),
  });

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <header className="sticky top-0 z-20 border-b border-[var(--border)] bg-[var(--bg)]/95 pt-safe backdrop-blur">
        <nav
          aria-label="Usos principales de la aplicación"
          className="mx-auto grid max-w-6xl grid-cols-2 sm:grid-cols-5 gap-1 px-3 py-2 sm:flex sm:px-4"
        >
          {VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              onClick={() => setView(v.id)}
              aria-pressed={view === v.id}
              className={`inline-flex items-center justify-center gap-1.5 rounded-full px-2 py-2 text-[13px] font-bold sm:gap-2 sm:px-4 sm:text-sm ${
                view === v.id
                  ? "bg-[var(--accent)] text-[var(--on-accent)]"
                  : "bg-[var(--surface2)] text-[var(--dim)]"
              }`}
            >
              <v.icon size={16} />
              {v.label}
            </button>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-6xl px-3 pb-16 pt-5 sm:px-4">
        {state.isPending && (
          <p className="py-16 text-center text-[var(--dim)]">
            Cargando el panel y el laboratorio…
          </p>
        )}
        {state.error && (
          <div className="rounded-[var(--radius)] border border-[var(--coral)] bg-[var(--surface)] p-4">
            <p className="font-semibold">No se ha podido cargar la aplicación.</p>
            <p className="mt-1 text-sm text-[var(--dim)]">{String(state.error)}</p>
            <button
              type="button"
              onClick={() => state.refetch()}
              className="mt-3 rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--on-accent)]"
            >
              Reintentar
            </button>
          </div>
        )}
        {state.data && view === "panel" && <Panel data={state.data} />}
        {view === "macro" && <Macro />}
        {view === "gradient" && <Gradient />}
        {state.data && view === "laboratorio" && <Lab data={state.data} />}
        {view === "metodologia" && <Methodology />}

        <footer className="mt-14 border-t border-[var(--border)] pt-4 text-xs leading-relaxed text-[var(--dim)]">
          Herramienta de estudio e investigación cuantitativa. No es asesoramiento financiero
          personalizado. Datos de mercado con su fecha en cada lectura; historia condicional
          de la presentación Macro Monitor fechada el 22-09-2026. La rentabilidad pasada,
          real o simulada, no garantiza resultados futuros.
        </footer>
      </main>
    </div>
  );
}
