import { ChartNoAxesCombined, Clock3, CircleAlert, TriangleAlert, Info } from "lucide-react";
import { Bar, CartesianGrid, Cell, ComposedChart, LabelList, Line, ReferenceArea, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, type TooltipProps } from "recharts";
import { Button } from "@/components/ui/button";
import { Selector } from "./filters";
import { META_COSTO, MARGEN_SALUDABLE, badgeEstado, curvaHoraria, pct, type Tienda } from "@/lib/planta";

function StoreTooltip({ active, payload }: TooltipProps<number, string>) {
  const t = payload?.[0]?.payload as Tienda | undefined;
  if (!active || !t) return null;
  return <div className="chart-tooltip"><strong>{t.nombre} · {t.ciudad}</strong><p>{t.zona}</p><p>Margen de contribución: {pct(t.margenPct)}</p><p>Nómina: {pct(t.costoLaboralPct, 2)}</p><span className={`badge ${badgeEstado(t.estado)}`}>{t.riesgo ?? "Dotación óptima"}</span></div>;
}

export function EfficiencyMatrix({ tiendas, onSelect }: { tiendas: Tienda[]; onSelect: (t: Tienda) => void }) {
  return (
    <section className="chart-panel" aria-label="Matriz estratégica de eficiencia">
      <div className="panel-header">
        <div><h2 className="panel-title"><ChartNoAxesCombined />Matriz estratégica de eficiencia</h2><p className="panel-subtitle">Margen de contribución vs. costo laboral · Análisis 2×2</p></div>
        <Button variant="ghost" size="icon" aria-label="Metas de la matriz" title="Costo laboral objetivo ≤ 12% · Margen saludable ≥ 22%" className="size-6 text-muted-foreground"><Info className="size-3.5" /></Button>
      </div>
      <div className="chart-body matrix-body">
        <ResponsiveContainer width="100%" height="100%">
          <ScatterChart margin={{ top: 16, right: 24, bottom: 26, left: 14 }} accessibilityLayer>
            <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" />
            <XAxis type="number" dataKey="margenPct" name="Margen" unit="%" domain={[10, 35]} ticks={[10, 15, 20, 25, 30, 35]} axisLine={false} tickLine={false} tickMargin={9} label={{ value: "Margen de contribución (%)", position: "bottom", offset: 10 }} />
            <YAxis type="number" dataKey="costoLaboralPct" name="Costo laboral" unit="%" domain={[0, 18]} ticks={[0, 4, 8, 12, 16]} width={43} axisLine={false} tickLine={false} tickMargin={8} label={{ value: "Costo laboral (%)", angle: -90, position: "insideLeft", offset: -6 }} />
            <ReferenceArea x1={10} x2={22} y1={0} y2={12} fill="var(--danger-soft)" fillOpacity={0.65} label={{ value: "Riesgo Comercial", position: "insideBottomLeft", fill: "var(--destructive)", fontSize: 9 }} />
            <ReferenceArea x1={22} x2={35} y1={0} y2={12} fill="var(--success-soft)" fillOpacity={0.6} />
            <ReferenceLine y={META_COSTO} stroke="var(--warning)" strokeDasharray="5 4" label={{ value: "Meta costo: 12%", position: "insideTopRight", fill: "var(--warning-ink)", fontSize: 9 }} />
            <ReferenceLine x={MARGEN_SALUDABLE} stroke="var(--primary)" strokeOpacity={0.5} strokeDasharray="5 4" label={{ value: "Margen saludable: 22%", position: "insideTopRight", fill: "var(--primary)", fontSize: 9 }} />
            <Tooltip content={<StoreTooltip />} cursor={{ strokeDasharray: "3 3" }} />
            <Scatter name="Tiendas" data={tiendas} onClick={(point: { payload?: Tienda }) => { if (point.payload) onSelect(point.payload); }} cursor="pointer" isAnimationActive={false}>
              {tiendas.map((t) => <Cell key={t.id} fill={t.id === "800" ? "var(--destructive)" : t.id === "905" ? "var(--warning)" : "var(--success)"} stroke="var(--card)" strokeWidth={2} />)}
              <LabelList dataKey="nombre" content={(props) => {
                const { x, y, width, value } = props;
                const id = String(value).replace("Tienda ", "");
                const dx = id === "179" ? -16 : id === "45" ? -25 : id === "551" ? 30 : id === "905" ? -10 : 0;
                const dy = id === "551" || id === "905" ? 24 : -13;
                return <text x={Number(x) + Number(width ?? 0) / 2 + dx} y={Number(y) + dy} fill="var(--foreground)" stroke="none" textAnchor="middle" fontSize={10} fontWeight={600}>{value}</text>;
              }} />
            </Scatter>
          </ScatterChart>
        </ResponsiveContainer>
      </div>
      <div className="chart-legend"><span className="legend-item"><i className="legend-dot" />Óptimo</span><span className="legend-item"><i className="legend-dot danger" />Riesgo Comercial</span><span className="legend-item"><i className="legend-dot warning" />Optimizable Malla</span></div>
      {tiendas.some((t) => t.id === "800" || t.id === "905") && <div className="matrix-insights">
        {tiendas.some((t) => t.id === "800") && <div className="matrix-insight"><CircleAlert className="text-destructive" /><div><strong>Tienda 800 · Zarzal</strong><p><span className="badge badge-danger">Riesgo Comercial</span></p><p>Margen 15,3% · Por debajo del objetivo</p></div></div>}
        {tiendas.some((t) => t.id === "905") && <div className="matrix-insight"><Clock3 className="text-warning-ink" /><div><strong>Tienda 905 · Cali</strong><p><span className="badge badge-warning">Optimizable Malla</span></p><p>Revisar dotación en horas de baja demanda</p></div></div>}
      </div>}
    </section>
  );
}

function HourTooltip({ active, payload, label }: TooltipProps<number, string>) {
  if (!active || !payload?.length) return null;
  return <div className="chart-tooltip"><strong>{label}</strong>{payload.map((p) => <p key={p.dataKey}>{p.name}: <b>{p.value}</b></p>)}</div>;
}

export function DemandCurve({ tienda, tiendas, onChange }: { tienda: Tienda; tiendas: Tienda[]; onChange: (id: string) => void }) {
  const data = curvaHoraria(tienda);
  return (
    <section className="chart-panel" aria-label="Curva de demanda y dotación horaria">
      <div className="panel-header">
        <div><h2 className="panel-title"><Clock3 />Demanda y dotación horaria</h2><p className="panel-subtitle">{tienda.ciudad} · {tienda.horario24h ? "24 horas" : "Operación diurna"} · Curva simulada</p></div>
        <Selector label="Tienda de la curva horaria" value={tienda.id} onChange={onChange} options={tiendas.map((t) => ({ value: t.id, label: t.nombre }))} className="chart-select" />
      </div>
      <div className="chart-body">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 19, right: 3, bottom: 13, left: 0 }} accessibilityLayer>
            <CartesianGrid stroke="var(--chart-grid)" vertical={false} strokeDasharray="3 3" />
            <XAxis dataKey="hora" tickLine={false} axisLine={false} tickMargin={10} interval={2} />
            <YAxis yAxisId="tickets" axisLine={false} tickLine={false} width={40} tickMargin={7} label={{ value: "Tickets", position: "top", offset: 9 }} />
            <YAxis yAxisId="people" orientation="right" domain={[0, 10]} ticks={[0, 2, 4, 6, 8, 10]} axisLine={false} tickLine={false} width={34} tickMargin={8} label={{ value: "Personas", position: "insideTopRight", offset: -13 }} />
            {tienda.horario24h && <ReferenceArea yAxisId="tickets" x1="02h" x2="05h" fill="var(--warning)" fillOpacity={0.11} />}
            <Tooltip content={<HourTooltip />} cursor={{ fill: "var(--accent)" }} />
            <Bar yAxisId="tickets" dataKey="tickets" name="Tickets" barSize={11} radius={[3, 3, 0, 0]} fill="var(--chart-bar)" isAnimationActive={false}>
              {data.map((p, i) => <Cell key={p.hora} fill={tienda.horario24h && i >= 2 && i <= 5 ? "var(--warning)" : "var(--chart-bar)"} />)}
            </Bar>
            <Line yAxisId="people" type="monotone" dataKey="optimos" name="Colaboradores óptimos" stroke="var(--primary)" strokeWidth={2.3} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <div className="chart-legend"><span className="legend-item"><i className="legend-bar" />Tickets por hora</span><span className="legend-item"><i className="legend-line" />Colaboradores óptimos</span>{tienda.horario24h && <span className="legend-item"><i className="legend-dot warning" />Franja crítica</span>}</div>
      {tienda.horario24h ? <div className="critical-alert"><TriangleAlert /><div><strong>Franja crítica 02:00 – 05:59</strong><p>Ventas marginales (2,3%) con causación plena de recargos nocturnos. <b>Reducir dotación a 1–2 colaboradores.</b></p></div></div> : <div className="critical-alert closed-alert"><Clock3 /><div><strong>Operación diurna simulada · 06:00 – 22:59</strong><p>Concentrar el apoyo en las horas de mayor demanda; horario ilustrativo no auditado.</p></div></div>}
    </section>
  );
}
