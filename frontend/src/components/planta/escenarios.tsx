import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Clock, ShieldAlert, SlidersHorizontal, Sparkles, TrendingDown } from "lucide-react";
import { fetchEscenariosTienda, type EscenarioTurno, type RespuestaEscenariosAPI } from "@/lib/api";
import { cop, pct } from "@/lib/planta";

export interface EscenarioSeleccionado {
  idTienda: string;
  nombreTienda: string;
  periodo: string;
  escenario: EscenarioTurno;
}

interface Props {
  idTienda: string;
  anioMes?: string;
  onSelectEscenario?: (seleccion: EscenarioSeleccionado) => void;
}

export function EscenariosTurnos({ idTienda, anioMes, onSelectEscenario }: Props) {
  const [data, setData] = useState<RespuestaEscenariosAPI | null>(null);
  const [seleccionado, setSeleccionado] = useState<string>("balanceado");
  const [pctCustom, setPctCustom] = useState<number>(30);
  const [cargando, setCargando] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let activo = true;
    setCargando(true);
    setError(null);

    fetchEscenariosTienda(idTienda, anioMes)
      .then((res) => {
        if (!activo) return;
        setData(res);
        setSeleccionado("balanceado");
      })
      .catch((err: unknown) => {
        if (!activo) return;
        setError(err instanceof Error ? err.message : "No se pudieron cargar los escenarios");
      })
      .finally(() => {
        if (activo) setCargando(false);
      });

    return () => {
      activo = false;
    };
  }, [idTienda, anioMes]);

  const escenarioPersonalizado = useMemo<EscenarioTurno | null>(() => {
    if (!data) return null;
    const base = data.linea_base;
    const ref = data.escenarios[0];
    const factorPe = ref && ref.ahorro_estimado_cop > 0 ? ref.reduccion_punto_equilibrio_cop / ref.ahorro_estimado_cop : 0;

    const ahorro = Math.round(base.costo_recargos_cop * (pctCustom / 100) * 100) / 100;
    const nominaProy = Math.round(Math.max(0, base.costo_laboral_cop - ahorro) * 100) / 100;
    const pctLaboralProy = base.ventas_pos_cop > 0 ? Math.round((nominaProy / base.ventas_pos_cop) * 10000) / 100 : 0;
    const reduccionPe = Math.round(ahorro * factorPe * 100) / 100;
    const peProy = Math.round(Math.max(0, base.punto_equilibrio_cop - reduccionPe) * 100) / 100;

    return {
      id: "personalizado",
      nombre: `Personalizado (-${pctCustom}%)`,
      recomendado: false,
      riesgo_operativo: pctCustom <= 20 ? "Bajo" : pctCustom <= 30 ? "Controlado" : "Medio-Alto",
      reduccion_recargos_pct: pctCustom,
      ahorro_estimado_cop: ahorro,
      costo_laboral_proyectado_cop: nominaProy,
      pct_costo_laboral_proyectado: pctLaboralProy,
      punto_equilibrio_proyectado_cop: peProy,
      reduccion_punto_equilibrio_cop: reduccionPe,
      descripcion: `Simulación a medida con reducción del ${pctCustom}% sobre recargos nocturnos y festivos.`,
    };
  }, [data, pctCustom]);

  useEffect(() => {
    if (!data || !onSelectEscenario) return;
    const activo =
      seleccionado === "personalizado"
        ? escenarioPersonalizado
        : data.escenarios.find((e) => e.id === seleccionado) ?? data.escenarios[0];

    if (activo) {
      onSelectEscenario({
        idTienda: data.id_tienda,
        nombreTienda: data.nombre_tienda,
        periodo: data.periodo,
        escenario: activo,
      });
    }
  }, [data, seleccionado, escenarioPersonalizado, onSelectEscenario]);

  if (cargando) {
    return (
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <p className="text-sm text-slate-500">Simulando escenarios de turnos para Tienda {idTienda}…</p>
      </section>
    );
  }

  if (error || !data) {
    return (
      <section className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
        No se pudo conectar con el motor prescriptivo ({error ?? "sin datos"}). Verifica que FastAPI esté activo en el puerto 8000.
      </section>
    );
  }

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm" aria-label="Simulador de escenarios de turnos">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-base font-semibold text-slate-900">
            <Sparkles className="size-4 text-emerald-600" />
            Simulador Prescriptivo de Turnos — {data.id_tienda} · {data.nombre_tienda}
          </h3>
          <p className="text-xs text-slate-500">
            Base actual: Nómina {pct(data.linea_base.pct_costo_laboral)} · Recargos {cop(data.linea_base.costo_recargos_cop)} ·{" "}
            {data.linea_base.horas_valle_detectadas} franjas valle detectadas
            {data.linea_base.franjas_valle.length > 0 ? ` (${data.linea_base.franjas_valle.join(", ")})` : ""}
          </p>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700">
          <Clock className="size-3.5" />
          Formato {data.formato}
        </span>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        {data.escenarios.map((esc) => {
          const activo = seleccionado === esc.id;
          return (
            <button
              key={esc.id}
              type="button"
              onClick={() => setSeleccionado(esc.id)}
              className={`flex flex-col justify-between rounded-xl border p-4 text-left transition ${
                activo
                  ? "border-emerald-600 bg-emerald-50/40 ring-2 ring-emerald-500/20"
                  : "border-slate-200 bg-white hover:border-slate-300"
              }`}
            >
              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-900">{esc.nombre}</span>
                  {esc.recomendado ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                      <CheckCircle2 className="size-3" /> Recomendado
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                      <ShieldAlert className="size-3" /> Riesgo {esc.riesgo_operativo}
                    </span>
                  )}
                </div>

                <div className="mb-3">
                  <div className="text-xs text-slate-500">Ahorro estimado (-{esc.reduccion_recargos_pct}% recargos)</div>
                  <div className="text-xl font-bold text-emerald-700">{cop(esc.ahorro_estimado_cop)}</div>
                </div>

                <p className="mb-3 text-xs leading-relaxed text-slate-600">{esc.descripcion}</p>
              </div>

              <div className="space-y-1.5 border-t border-slate-200/80 pt-3 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500">% Costo laboral proyectado</span>
                  <span className="font-semibold text-slate-900">{pct(esc.pct_costo_laboral_proyectado)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Reducción Punto de Equilibrio</span>
                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                    <TrendingDown className="size-3" />
                    {cop(esc.reduccion_punto_equilibrio_cop)}
                  </span>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {escenarioPersonalizado && (
        <div
          onClick={() => setSeleccionado("personalizado")}
          className={`mt-4 cursor-pointer rounded-xl border p-4 transition ${
            seleccionado === "personalizado"
              ? "border-emerald-600 bg-emerald-50/40 ring-2 ring-emerald-500/20"
              : "border-slate-200 bg-slate-50/70 hover:border-slate-300"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="size-4 text-emerald-700" />
              <span className="text-sm font-semibold text-slate-900">Simulador a medida</span>
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">
                -{pctCustom}% recargos
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <span>
                Ahorro: <strong className="text-emerald-700">{cop(escenarioPersonalizado.ahorro_estimado_cop)}</strong>
              </span>
              <span>
                % Nómina proy.: <strong className="text-slate-900">{pct(escenarioPersonalizado.pct_costo_laboral_proyectado)}</strong>
              </span>
              <span>
                Reducción PE: <strong className="text-emerald-700">{cop(escenarioPersonalizado.reduccion_punto_equilibrio_cop)}</strong>
              </span>
            </div>
          </div>

          <div className="mt-3 flex items-center gap-3">
            <span className="text-xs font-medium text-slate-500">5%</span>
            <input
              type="range"
              min={5}
              max={50}
              step={1}
              value={pctCustom}
              aria-label="Porcentaje personalizado de reducción de recargos"
              onChange={(e) => {
                setPctCustom(Number(e.target.value));
                setSeleccionado("personalizado");
              }}
              className="h-2 w-full cursor-pointer accent-emerald-600"
            />
            <span className="text-xs font-medium text-slate-500">50%</span>
          </div>
        </div>
      )}
    </section>
  );
}