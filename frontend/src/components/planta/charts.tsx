import { useMemo, useState } from "react";
import { ChartNoAxesCombined, Clock3, CircleAlert, TriangleAlert, Info } from "lucide-react";
import {
  Area,
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  LabelList,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipProps,
} from "recharts";
import { Button } from "@/components/ui/button";
import { Selector } from "./filters";
import {
  META_COSTO,
  MARGEN_SALUDABLE,
  badgeEstado,
  cop,
  curvaHoraria,
  pct,
  type PuntoCurva,
  type Tienda,
} from "@/lib/planta";

function StoreTooltip({ active, payload }: TooltipProps<number, string>) {
  const t = payload?.[0]?.payload as Tienda | undefined;
  if (!active || !t) return null;
  return (
    <div className="chart-tooltip">
      <strong>
        {t.nombre} · {t.ciudad}
      </strong>
      <p>{t.zona}</p>
      <p>Margen ponderado: {pct(t.margenPct)}</p>
      <p>Costo laboral: {pct(t.costoLaboralPct, 2)}</p>
      {t.puntoEquilibrio ? <p>Punto de equilibrio: {cop(t.puntoEquilibrio)}</p> : null}
      <span className={`badge ${badgeEstado(t.estado)}`}>{t.riesgo ?? "Dotación óptima"}</span>
    </div>
  );
}

function calcularDyEtiqueta(id: string, puntos: Tienda[]): number {
  const ordenados = [...puntos].sort((a, b) => a.margenPct - b.margenPct || a.id.localeCompare(b.id));
  const dyPorId: Record<string, number> = {};
  for (let i = 0; i < ordenados.length; i++) {
    const actual = ordenados[i]!;
    let dy = -11;
    for (let j = i - 1; j >= 0; j--) {
      const prev = ordenados[j]!;
      if (
        Math.abs(actual.margenPct - prev.margenPct) <= 1.2 &&
        Math.abs(actual.costoLaboralPct - prev.costoLaboralPct) <= 1.2 &&
        dyPorId[prev.id] === -11
      ) {
        dy = 16;
        break;
      }
    }
    dyPorId[actual.id] = dy;
  }
  return dyPorId[id] ?? -11;
}

export type EstadoMatriz = Tienda["estado"];

export function seleccionarTopMatriz(tiendas: Tienda[], limite = 5) {
  const optimos = tiendas
    .filter((t) => t.estado === "Óptimo")
    .sort((a, b) => (b.margenPct - b.costoLaboralPct) - (a.margenPct - a.costoLaboralPct) || b.margenPct - a.margenPct);

  const optimizables = tiendas
    .filter((t) => t.estado === "Optimizable Malla")
    .sort((a, b) => b.costoLaboralPct - a.costoLaboralPct || a.margenPct - b.margenPct);

  const criticos = tiendas
    .filter((t) => t.estado === "Crítico")
    .sort((a, b) => a.margenPct - b.margenPct || b.costoLaboralPct - a.costoLaboralPct);

  const topOptimos = optimos.slice(0, limite);
  const topOptimizables = optimizables.slice(0, limite);
  const topCriticos = criticos.slice(0, limite);

  const visibles = [...topOptimos, ...topOptimizables, ...topCriticos];

  return {
    visibles,
    listas: {
      Óptimo: optimos,
      "Optimizable Malla": optimizables,
      Crítico: criticos,
    } as Record<EstadoMatriz, Tienda[]>,
    totales: {
      optimo: optimos.length,
      optimizable: optimizables.length,
      critico: criticos.length,
      total: tiendas.length,
    },
    mostrados: {
      optimo: topOptimos.length,
      optimizable: topOptimizables.length,
      critico: topCriticos.length,
      total: visibles.length,
    },
  };
}

function textoContador(mostrados: number, total: number, verTodas: boolean) {
  if (!verTodas && total > mostrados) return `Top ${mostrados} de ${total}`;
  return `${mostrados} de ${total}`;
}

const META_ESTADO: Record<EstadoMatriz, { titulo: string; dotClass: string }> = {
  Óptimo: { titulo: "Óptimo", dotClass: "legend-dot" },
  Crítico: { titulo: "Riesgo Comercial", dotClass: "legend-dot danger" },
  "Optimizable Malla": { titulo: "Optimizable Malla", dotClass: "legend-dot warning" },
};

export function EfficiencyMatrix({ tiendas, onSelect }: { tiendas: Tienda[]; onSelect: (t: Tienda) => void }) {
  const [verTodas, setVerTodas] = useState(false);
  const [hoverEstado, setHoverEstado] = useState<EstadoMatriz | null>(null);
  const [activos, setActivos] = useState<Record<EstadoMatriz, boolean>>({
    Óptimo: true,
    Crítico: true,
    "Optimizable Malla": true,
  });

  const resumen = useMemo(() => seleccionarTopMatriz(tiendas, 5), [tiendas]);
  const hayRecorte = resumen.totales.total > resumen.mostrados.total;

  const basePuntos = useMemo(() => {
    if (!verTodas) return resumen.visibles;
    return [
      ...resumen.listas["Óptimo"],
      ...resumen.listas["Optimizable Malla"],
      ...resumen.listas["Crítico"],
    ];
  }, [resumen, verTodas]);

  const puntosFiltrados = useMemo(
    () => basePuntos.filter((t) => activos[t.estado]),
    [basePuntos, activos],
  );

  const criticas = resumen.listas["Crítico"];
  const optimizables = resumen.listas["Optimizable Malla"];

  const toggleEstado = (estado: EstadoMatriz) => {
    setActivos((prev) => ({ ...prev, [estado]: !prev[estado] }));
  };

  const mostrarEtiquetas = puntosFiltrados.length <= 15;
  const tiendasHover = hoverEstado ? resumen.listas[hoverEstado] : [];

  return (
    <section className="chart-panel" aria-label="Matriz estratégica de eficiencia">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">
            <ChartNoAxesCombined />
            Matriz estratégica de eficiencia
          </h2>
          <p className="panel-subtitle">
            Margen de contribución vs. costo laboral ·{" "}
            {hayRecorte && !verTodas
              ? `Top 5 por estado (${resumen.mostrados.total} de ${resumen.totales.total} tiendas)`
              : `${resumen.totales.total} tiendas en vista`}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {hayRecorte && (
            <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setVerTodas(false)}
                className={`rounded px-2 py-0.5 font-medium transition-colors ${!verTodas ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-700"}`}
              >
                Top 5
              </button>
              <button
                type="button"
                onClick={() => setVerTodas(true)}
                className={`rounded px-2 py-0.5 font-medium transition-colors ${verTodas ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-700"}`}
              >
                Todas ({resumen.totales.total})
              </button>
            </div>
          )}
          <Button
            variant="ghost"
            size="icon"
            aria-label="Metas de la matriz"
            title="Costo laboral objetivo ≤ 12% · Margen saludable ≥ 22%"
            className="size-6 text-muted-foreground"
          >
            <Info className="size-3.5" />
          </Button>
        </div>
      </div>
      <div className="chart-body matrix-body" style={{ height: "380px" }}>
        <ResponsiveContainer width="100%" height="100%">
          <ScatterChart margin={{ top: 16, right: 24, bottom: 26, left: 14 }} accessibilityLayer>
            <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" />
            <XAxis
              type="number"
              dataKey="margenPct"
              name="Margen"
              unit="%"
              domain={[10, 36]}
              ticks={[10, 15, 20, 25, 30, 35]}
              axisLine={false}
              tickLine={false}
              tickMargin={9}
              label={{ value: "Margen de contribución (%)", position: "bottom", offset: 10 }}
            />
            <YAxis
              type="number"
              dataKey="costoLaboralPct"
              name="Costo laboral"
              unit="%"
              domain={[0, 18]}
              ticks={[0, 4, 8, 12, 16]}
              width={43}
              axisLine={false}
              tickLine={false}
              tickMargin={8}
              label={{ value: "Costo laboral (%)", angle: -90, position: "insideLeft", offset: -6 }}
            />
            <ReferenceArea
              x1={10}
              x2={22}
              y1={0}
              y2={12}
              fill="var(--danger-soft)"
              fillOpacity={0.65}
              label={{ value: "Riesgo Comercial", position: "insideBottomLeft", fill: "var(--destructive)", fontSize: 9 }}
            />
            <ReferenceArea x1={22} x2={36} y1={0} y2={12} fill="var(--success-soft)" fillOpacity={0.6} />
            <ReferenceLine
              y={META_COSTO}
              stroke="var(--warning)"
              strokeDasharray="5 4"
              label={{ value: "Meta costo: 12%", position: "insideTopRight", fill: "var(--warning-ink)", fontSize: 9 }}
            />
            <ReferenceLine
              x={MARGEN_SALUDABLE}
              stroke="var(--primary)"
              strokeOpacity={0.5}
              strokeDasharray="5 4"
              label={{ value: "Margen saludable: 22%", position: "insideTopRight", fill: "var(--primary)", fontSize: 9 }}
            />
            <Tooltip content={<StoreTooltip />} cursor={{ strokeDasharray: "3 3" }} />
            <Scatter
              name="Tiendas"
              data={puntosFiltrados}
              onClick={(point: { payload?: Tienda }) => {
                if (point.payload) onSelect(point.payload);
              }}
              cursor="pointer"
              isAnimationActive={false}
            >
              {puntosFiltrados.map((t) => (
                <Cell
                  key={t.id}
                  fill={
                    t.estado === "Crítico"
                      ? "var(--destructive)"
                      : t.estado === "Optimizable Malla"
                        ? "var(--warning)"
                        : "var(--success)"
                  }
                  fillOpacity={0.85}
                  stroke="var(--card)"
                  strokeWidth={2}
                />
              ))}
              {mostrarEtiquetas && (
                <LabelList
                  dataKey="nombre"
                  content={(props) => {
                    const { x, y, width, value } = props;
                    const id = String(value).split("·")[0]?.trim() ?? String(value);
                    const dy = calcularDyEtiqueta(id, puntosFiltrados);
                    return (
                      <text
                        x={Number(x) + Number(width ?? 0) / 2}
                        y={Number(y) + dy}
                        fill="var(--foreground)"
                        stroke="none"
                        textAnchor="middle"
                        fontSize={10}
                        fontWeight={600}
                      >
                        {id}
                      </text>
                    );
                  }}
                />
              )}
            </Scatter>
          </ScatterChart>
        </ResponsiveContainer>
      </div>

      {/* Leyenda interactiva con ventana flotante de detalle por convención */}
      <div
        className="relative"
        onMouseLeave={() => setHoverEstado(null)}
      >
        {hoverEstado && (
          <div className="absolute bottom-full left-1/2 z-30 w-[min(760px,96%)] -translate-x-1/2 pb-2">
            <div className="rounded-lg border border-slate-200 bg-white p-3 shadow-xl">
              <div className="mb-2 flex items-center justify-between border-b border-slate-100 pb-1.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                  <i className={META_ESTADO[hoverEstado].dotClass} />
                  <span>{META_ESTADO[hoverEstado].titulo}</span>
                  <span className="font-normal text-slate-500">
                    ({tiendasHover.length} {tiendasHover.length === 1 ? "punto de venta" : "puntos de venta"})
                  </span>
                </div>
                <span className="text-[10.5px] text-slate-400">Clic en una fila para ver plan</span>
              </div>

              {tiendasHover.length === 0 ? (
                <p className="py-2 text-center text-xs text-slate-500">
                  No hay puntos de venta clasificados en esta convención para el filtro actual.
                </p>
              ) : (
                <div className="max-h-56 overflow-y-auto">
                  <table className="w-full border-collapse text-left text-[11px]">
                    <thead className="sticky top-0 bg-slate-50 text-slate-500">
                      <tr>
                        <th className="px-2 py-1.5 font-medium">Punto de venta</th>
                        <th className="px-2 py-1.5 font-medium">Zona</th>
                        <th className="px-2 py-1.5 text-right font-medium">Margen pond.</th>
                        <th className="px-2 py-1.5 text-right font-medium">Costo laboral</th>
                        <th className="px-2 py-1.5 text-right font-medium">Pto. equilibrio</th>
                        <th className="px-2 py-1.5 font-medium">Diagnóstico</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {tiendasHover.map((t) => (
                        <tr
                          key={t.id}
                          onClick={() => {
                            setHoverEstado(null);
                            onSelect(t);
                          }}
                          className="cursor-pointer transition-colors hover:bg-slate-50"
                        >
                          <td className="px-2 py-1.5 font-medium text-slate-800">
                            {t.nombre} · <span className="font-normal text-slate-500">{t.ciudad}</span>
                          </td>
                          <td className="px-2 py-1.5 text-slate-600">{t.zona}</td>
                          <td className="px-2 py-1.5 text-right tabular-nums text-slate-700">{pct(t.margenPct)}</td>
                          <td className="px-2 py-1.5 text-right tabular-nums text-slate-700">{pct(t.costoLaboralPct, 2)}</td>
                          <td className="px-2 py-1.5 text-right tabular-nums text-slate-700">
                            {t.puntoEquilibrio ? cop(t.puntoEquilibrio) : "—"}
                          </td>
                          <td className="px-2 py-1.5">
                            <span className={`badge ${badgeEstado(t.estado)}`}>{t.riesgo ?? "Dotación óptima"}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        <div className="chart-legend" role="group" aria-label="Filtros de estado en matriz">
          <button
            type="button"
            onClick={() => toggleEstado("Óptimo")}
            onMouseEnter={() => setHoverEstado("Óptimo")}
            className={`legend-item cursor-pointer transition-opacity ${activos["Óptimo"] ? "opacity-100" : "opacity-40 line-through"}`}
            aria-pressed={activos["Óptimo"]}
          >
            <i className="legend-dot" />
            Óptimo ({textoContador(resumen.mostrados.optimo, resumen.totales.optimo, verTodas)})
          </button>
          <button
            type="button"
            onClick={() => toggleEstado("Crítico")}
            onMouseEnter={() => setHoverEstado("Crítico")}
            className={`legend-item cursor-pointer transition-opacity ${activos["Crítico"] ? "opacity-100" : "opacity-40 line-through"}`}
            aria-pressed={activos["Crítico"]}
          >
            <i className="legend-dot danger" />
            Riesgo Comercial ({textoContador(resumen.mostrados.critico, resumen.totales.critico, verTodas)})
          </button>
          <button
            type="button"
            onClick={() => toggleEstado("Optimizable Malla")}
            onMouseEnter={() => setHoverEstado("Optimizable Malla")}
            className={`legend-item cursor-pointer transition-opacity ${activos["Optimizable Malla"] ? "opacity-100" : "opacity-40 line-through"}`}
            aria-pressed={activos["Optimizable Malla"]}
          >
            <i className="legend-dot warning" />
            Optimizable Malla ({textoContador(resumen.mostrados.optimizable, resumen.totales.optimizable, verTodas)})
          </button>
        </div>
      </div>

      {(criticas.length > 0 || optimizables.length > 0) && (
        <div className="matrix-insights">
          {criticas.slice(0, 1).map((t) => (
            <div key={t.id} className="matrix-insight">
              <CircleAlert className="text-destructive" />
              <div>
                <strong>
                  {t.nombre} · {t.ciudad}
                </strong>
                <p>
                  <span className="badge badge-danger">Riesgo Comercial</span>
                </p>
                <p>Margen {pct(t.margenPct)} · Por debajo del objetivo</p>
              </div>
            </div>
          ))}
          {optimizables.slice(0, 1).map((t) => (
            <div key={t.id} className="matrix-insight">
              <Clock3 className="text-warning-ink" />
              <div>
                <strong>
                  {t.nombre} · {t.ciudad}
                </strong>
                <p>
                  <span className="badge badge-warning">Optimizable Malla</span>
                </p>
                <p>Revisar dotación en horas de baja demanda</p>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

interface PuntoCurvaExtendido extends PuntoCurva {
  horaLabel: string;
  personasNecesarias: number;
  personasReales: number;
  facturaPromedio: number;
  ventaProm: number;
  franjaSugerida: number;
  enFranjaSugerida: boolean;
}

function formatoMiles(valor: unknown) {
  const num = Number(valor);
  if (!Number.isFinite(num) || num <= 0) return "";
  return `${Math.round(num / 1000)} mil`;
}

function DemandTooltip({ active, payload }: TooltipProps<number, string>) {
  const p = payload?.[0]?.payload as PuntoCurvaExtendido | undefined;
  if (!active || !p) return null;
  return (
    <div className="chart-tooltip">
      <strong>Hora {p.hora}</strong>
      <p>Venta promedio: {cop(p.ventaProm)}</p>
      <p>Factura promedio (tickets): {p.facturaPromedio}</p>
      <p>Personas necesarias: {p.personasNecesarias}</p>
      <p>Personas reales horarias: {p.personasReales}</p>
      <p>Franja sugerida: {p.enFranjaSugerida ? "Activa" : "Fuera de umbral"}</p>
    </div>
  );
}

export function DemandCurve({
  tienda,
  tiendas,
  onChange,
  curvaReal,
  presupuesto,
}: {
  tienda: Tienda;
  tiendas: Tienda[];
  onChange: (id: string) => void;
  curvaReal?: PuntoCurva[] | null;
  presupuesto?: number | null;
}) {
  const baseData = curvaReal ?? curvaHoraria(tienda);
  const franjasValle = baseData.filter((p) => p.alerta === "FRANJA_VALLE").map((p) => p.hora);

  // Ticket promedio estimado de respaldo mientras se integra venta horaria directa en Fase 4
  const ticketMedioEstimado = 28000;

  const maxIzquierdo = Math.max(
    10,
    Math.ceil(Math.max(...baseData.map((p) => Math.max(p.tickets, p.optimos + 2))) / 10) * 10,
  );

  const data: PuntoCurvaExtendido[] = baseData.map((p) => {
    const ext = p as PuntoCurva & {
      ventas?: number;
      personasReales?: number;
      franjaSugerida?: number;
    };
    const ventaProm = ext.ventas ?? p.ventasProm ?? Math.round(p.tickets * ticketMedioEstimado);
    const personasNecesarias = p.optimos;
    const personasReales =
      ext.personasReales ?? (p.alerta === "FRANJA_VALLE" ? Math.max(1, p.optimos + 1) : p.optimos);
    const enFranjaSugerida =
      ext.franjaSugerida !== undefined ? ext.franjaSugerida > 0 : p.alerta !== "FRANJA_VALLE" && p.optimos > 0;

    return {
      ...p,
      horaLabel: p.hora.replace("h", "").replace(/^0(?=\d)/, ""),
      personasNecesarias,
      personasReales,
      facturaPromedio: p.tickets,
      ventaProm,
      franjaSugerida: enFranjaSugerida ? maxIzquierdo : 0,
      enFranjaSugerida,
    };
  });

  const maxVentas = Math.max(
    50000,
    Math.ceil(Math.max(...data.map((d) => d.ventaProm)) / 25000) * 25000,
  );

  return (
    <section className="chart-panel" aria-label="Curva de demanda y dotación horaria">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">
            <Clock3 />
            Demanda y dotación horaria
          </h2>
          <p className="panel-subtitle">
            {tienda.ciudad} · {tienda.horario24h ? "Formato 24H" : `Formato ${tienda.formato ?? "Diurno"}`}
            {presupuesto ? ` · Planta ppto: ${presupuesto} pers.` : ""}
            {curvaReal ? " · Base POS auditada" : " · Respaldo local"}
          </p>
        </div>
        <Selector
          label="Tienda de la curva horaria"
          value={tienda.id}
          onChange={onChange}
          options={tiendas.map((t) => ({ value: t.id, label: t.nombre }))}
          className="chart-select"
        />
      </div>

      <div className="mb-3 ml-9 flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-[10.5px] leading-none text-slate-500">
        <span className="inline-flex items-center gap-1 whitespace-nowrap">
          <span className="inline-block h-2 w-2.5 rounded-[2px] bg-[#2e6b34]" />
          Personas necesarias
        </span>
        <span className="inline-flex items-center gap-1 whitespace-nowrap">
          <span className="inline-block h-2 w-2.5 rounded-[2px] bg-[#009999]" />
          Personas reales horarias
        </span>
        <span className="inline-flex items-center gap-1 whitespace-nowrap">
          <span className="inline-block h-0.5 w-2.5 rounded-full bg-[#ef4444]" />
          Vta - Prom
        </span>
        <span className="inline-flex items-center gap-1 whitespace-nowrap">
          <span className="inline-block h-2 w-2.5 rounded-[2px] border border-[#4b5563] bg-slate-300/60" />
          Franja horario sugerido
        </span>
        <span className="inline-flex items-center gap-1 whitespace-nowrap">
          <span className="inline-block h-0.5 w-2.5 rounded-full bg-[#388e3c]" />
          Factura promedio
        </span>
      </div>

      <div className="chart-body" style={{ height: "420px" }}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 22, right: 12, bottom: 10, left: 0 }} accessibilityLayer>
            <defs>
              <linearGradient id="ventaGradiente" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#ef4444" stopOpacity={0.18} />
                <stop offset="95%" stopColor="#ef4444" stopOpacity={0.01} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke="var(--chart-grid)" vertical={false} strokeDasharray="3 3" />
            <XAxis dataKey="horaLabel" tickLine={false} axisLine={{ stroke: "#cbd5e1" }} tickMargin={8} />
            <YAxis
              yAxisId="left"
              domain={[0, maxIzquierdo]}
              axisLine={{ stroke: "#cbd5e1" }}
              tickLine={false}
              width={36}
            />
            <YAxis
              yAxisId="right"
              orientation="right"
              domain={[0, maxVentas]}
              axisLine={false}
              tickLine={false}
              width={56}
              tickFormatter={(v: number) => (v === 0 ? "0" : `${Math.round(v / 1000)} mil`)}
            />
            <Tooltip content={<DemandTooltip />} cursor={{ fill: "rgba(15, 23, 42, 0.04)" }} />

            {/* Área gris: Franja de horario sugerido */}
            <Area
              yAxisId="left"
              type="linear"
              dataKey="franjaSugerida"
              name="Franja Horario Sugerido"
              stroke="#4b5563"
              strokeWidth={1.5}
              fill="#94a3b8"
              fillOpacity={0.22}
              isAnimationActive={false}
            />

            {/* Barras: Personas Necesarias (verde oscuro) y Personas Reales (verde agua) */}
            <Bar
              yAxisId="left"
              dataKey="personasNecesarias"
              name="Personas Necesarias"
              fill="#2e6b34"
              barSize={9}
              radius={[2, 2, 0, 0]}
              isAnimationActive={false}
            >
              <LabelList
                dataKey="personasNecesarias"
                position="top"
                offset={4}
                formatter={(v: unknown) => {
                  const n = Math.round(Number(v));
                  return Number.isFinite(n) && n > 0 ? String(n) : "";
                }}
                style={{ fill: "#2e6b34", fontSize: 10, fontWeight: 700 }}
              />
            </Bar>
            <Bar
              yAxisId="left"
              dataKey="personasReales"
              name="Personas Reales Horarias"
              fill="#009999"
              barSize={9}
              radius={[2, 2, 0, 0]}
              isAnimationActive={false}
            >
              <LabelList
                dataKey="personasReales"
                position="top"
                offset={4}
                formatter={(v: unknown) => {
                  const n = Math.round(Number(v));
                  return Number.isFinite(n) && n > 0 ? String(n) : "";
                }}
                style={{ fill: "#009999", fontSize: 10, fontWeight: 700 }}
              />
            </Bar>

            {/* Línea verde: Factura Promedio (tickets) */}
            <Line
              yAxisId="left"
              type="monotone"
              dataKey="facturaPromedio"
              name="Factura Promedio"
              stroke="#388e3c"
              strokeWidth={1.8}
              dot={{ r: 3, fill: "#388e3c" }}
              activeDot={{ r: 5 }}
              isAnimationActive={false}
            >
              <LabelList
                dataKey="facturaPromedio"
                position="top"
                offset={7}
                formatter={(v: unknown) => {
                  const n = Math.round(Number(v));
                  return Number.isFinite(n) && n > 0 ? String(n) : "";
                }}
                style={{ fill: "#2e6b34", fontSize: 10, fontWeight: 700 }}
              />
            </Line>

            {/* Línea roja con área suave: Vta Prom */}
            <Area
              yAxisId="right"
              type="monotone"
              dataKey="ventaProm"
              name="Vta Prom"
              stroke="#ef4444"
              strokeWidth={2}
              fill="url(#ventaGradiente)"
              dot={{ r: 3.5, fill: "#ef4444" }}
              activeDot={{ r: 5 }}
              isAnimationActive={false}
            >
              <LabelList
                dataKey="ventaProm"
                position="top"
                offset={8}
                formatter={formatoMiles}
                style={{ fill: "#ef4444", fontSize: 10, fontWeight: 600 }}
              />
            </Area>
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      {franjasValle.length > 0 ? (
        <div className="critical-alert">
          <TriangleAlert />
          <div>
            <strong>
              Oportunidad en franjas valle ({franjasValle.slice(0, 5).join(", ")}
              {franjasValle.length > 5 ? "…" : ""})
            </strong>
            <p>
              Demanda inferior al umbral mínimo en POS real.{" "}
              <b>Insumo para recortar extremo horario o ajustar turnos sugeridos.</b>
            </p>
          </div>
        </div>
      ) : (
        <div className="critical-alert closed-alert">
          <Clock3 />
          <div>
            <strong>Operación equilibrada en todas las franjas activas</strong>
            <p>Todas las horas abiertas superan el umbral mínimo de productividad.</p>
          </div>
        </div>
      )}
    </section>
  );
}