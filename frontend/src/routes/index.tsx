import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowDownToLine, ArrowRight, CalendarDays, ChartNoAxesCombined, Check, ChevronRight, CircleDollarSign, ClipboardList, Cross, Filter, PiggyBank, ShieldCheck, Store, TrendingUp, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Selector } from "@/components/planta/filters";
import { DemandCurve, EfficiencyMatrix } from "@/components/planta/charts";
import { EscenariosTurnos, type EscenarioSeleccionado } from "@/components/planta/escenarios";
import { fetchCurvaTienda, fetchTiendasMatriz } from "@/lib/api";
import { ESTADOS, badgeEstado, puntoEstado, ZONAS, calcularKpis, ciudadesDisponibles, cop, filtrarTiendas, pct, tiendasDisponibles, TIENDAS, type PuntoCurva, type Filtros, type Tienda } from "@/lib/planta";
import { descargarInforme } from "@/lib/informe";

export const Route = createFileRoute("/")({
  head: () => ({ meta: [
    { title: "COPSERVIR — Control de Planta y Dotación Óptima" },
    { name: "description", content: "Panel estratégico COPSERVIR: indicadores de eficiencia laboral, demanda horaria y planes de dotación óptima para tiendas farmacéuticas en Colombia." },
    { property: "og:title", content: "COPSERVIR — Control de Planta y Dotación Óptima" },
    { property: "og:description", content: "Ventas, costos laborales y dotación horaria en un panel de gestión estratégica." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary_large_image" },
  ] }),
  component: Index,
});

const TODOS = { value: "Todas", label: "Todas" };

const PERIODOS = [
  { value: "Q1", label: "Q1 · Enero – Marzo" },
  { value: "2026-01", label: "Enero 2026" },
  { value: "2026-02", label: "Febrero 2026" },
  { value: "2026-03", label: "Marzo 2026" },
];


function Kpis({ tiendas }: { tiendas: Tienda[] }) {
  const k = calcularKpis(tiendas);
  return <section className="kpi-grid" aria-label="Indicadores principales">
    <article className="kpi"><div className="kpi-header"><h2 className="kpi-label">Ventas totales Q1</h2><span className="kpi-icon"><CircleDollarSign /></span></div><div className="kpi-value">{cop(k.ventas).replace(" COP", "")}<small>COP</small></div><p className="kpi-note"><Store />Consolidado de {tiendas.length} tiendas</p></article>
    <article className="kpi kpi-optimal"><div className="kpi-header"><h2 className="kpi-label">% Nómina</h2><span className="kpi-icon"><Wallet /></span></div><div className="kpi-value">{pct(k.costoLaboralPct)}</div><div className="kpi-note"><span className={`badge ${k.cumpleMeta ? "badge-success" : "badge-danger"}`}><Check />Meta ≤ 12,0% {k.cumpleMeta ? "Cumplida" : "No cumplida"}</span></div></article>
    <article className="kpi kpi-savings"><div className="kpi-header"><h2 className="kpi-label">Ahorro Meta</h2><span className="kpi-icon"><PiggyBank /></span></div><div className="kpi-value">{cop(k.ahorro).replace(" COP", "")}<small>COP</small></div><p className="kpi-note"><TrendingUp />Meta del 25% de recargos</p></article>
    <article className="kpi"><div className="kpi-header"><h2 className="kpi-label">Margen ponderado</h2><span className="kpi-icon"><ChartNoAxesCombined /></span></div><div className="kpi-value">{pct(k.margenPct)}</div><p className="kpi-note"><span className="text-success-ink"><TrendingUp /></span>Margen saludable ≥ 22,0%</p></article>
  </section>;
}

function Index() {
  
  const [periodo, setPeriodo] = useState("Q1");
  const [baseTiendas, setBaseTiendas] = useState<Tienda[]>(TIENDAS);
  const [fuenteDatos, setFuenteDatos] = useState<"PostgreSQL" | "Respaldo local">("Respaldo local");
  const [curvaReal, setCurvaReal] = useState<PuntoCurva[] | undefined>(undefined);
  const [presupuestoCurva, setPresupuestoCurva] = useState<number | undefined>(undefined);
  
  const [filtros, setFiltros] = useState<Filtros>({ zona: "Todas", ciudad: "Todas", tienda: "Todas" });
  const [tab, setTab] = useState("general");
  const [curvaId, setCurvaId] = useState("905");
  const [estado, setEstado] = useState("Todas");
  const [detalle, setDetalle] = useState<Tienda | null>(null);
  const [descargado, setDescargado] = useState(false);
  const [escenarioActivo, setEscenarioActivo] = useState<EscenarioSeleccionado | null>(null);

  useEffect(() => {
    let activo = true;
    fetchTiendasMatriz(periodo)
      .then((datos) => {
        if (!activo || datos.length === 0) return;
        setBaseTiendas(datos);
        setFuenteDatos("PostgreSQL");
      })
      .catch(() => {
        if (!activo) return;
        setBaseTiendas(TIENDAS);
        setFuenteDatos("Respaldo local");
      });
    return () => { activo = false; };
  }, [periodo]);

  const geograficas = filtrarTiendas(filtros);
  const tiendas = filtrarTiendas({ ...filtros, estado });
  const curvaTienda = tiendas.find((t) => t.id === curvaId) ?? tiendas[0];
  const tabla = tiendas;
  const criticas = tiendas.filter((t) => t.estado !== "Óptimo").length;
  const k = calcularKpis(tiendas);

  useEffect(() => {
    if (!curvaTienda) return;
    let activo = true;
    fetchCurvaTienda(curvaTienda.id, periodo)
      .then((res) => {
        if (!activo) return;
        setCurvaReal(res.puntos);
        setPresupuestoCurva(res.presupuesto);
      })
      .catch(() => {
        if (!activo) return;
        setCurvaReal(undefined);
        setPresupuestoCurva(undefined);
      });
    return () => { activo = false; };
  }, [curvaTienda?.id, periodo]);

  function exportar() {
    descargarInforme(
      tiendas, { ...filtros, estado },
      { periodo, fuente: fuenteDatos, escenario: escenarioActivo },
    );
    setDescargado(true);
    setTimeout(() => setDescargado(false), 3500);
  }

  return <>
    <header className="app-header"><div className="header-inner">
      <div className="brand"><span className="brand-symbol"><Cross className="size-6" strokeWidth={3} /></span><div><div className="brand-name">COPSERVIR</div><div className="brand-caption">Control de Planta y Dotación Óptima</div></div></div>
      <div className="header-meta"><div className="period"><CalendarDays className="size-4" /><span>Periodo de análisis <strong>Q1 · Enero – Marzo</strong></span></div><span className="header-divider" /><div className="avatar" title="Gestión de Talento Humano">TH</div></div>
    </div></header>

    <main className="dashboard fade-in">
      <div className="page-intro"><div><p className="eyebrow">GESTIÓN ESTRATÉGICA DE TALENTO HUMANO</p><h1 className="page-title">Control de planta</h1><p className="page-subtitle">Eficiencia operativa, costos laborales y dotación óptima de la red.</p></div>
        <Button onClick={exportar} className="report-button" aria-label="Descargar informe ejecutivo">{descargado ? <Check /> : <ArrowDownToLine />}<span>{descargado ? "Informe descargado" : "Descargar informe"}</span></Button>
      </div>

      <div className="nav-tabs" role="tablist" aria-label="Vistas del panel"><Button variant="tab" role="tab" id="tab-general" aria-selected={tab === "general"} aria-controls="panel-general" onClick={() => setTab("general")}><ChartNoAxesCombined />Visión general</Button><Button variant="tab" role="tab" id="tab-plan" aria-selected={tab === "plan"} aria-controls="panel-plan" onClick={() => setTab("plan")}><ClipboardList />Plan de acción <span className="badge badge-warning">{criticas}</span></Button></div>

      <div className="filter-row">
        <div className="filter-label"><Filter className="size-3.5" />Filtrar por</div>
        <div className="filter"><label htmlFor="periodo">Periodo</label><Selector id="periodo" label="Periodo" value={periodo} onChange={setPeriodo} options={PERIODOS} className="filter-select" /></div><ChevronRight className="filter-arrow" />
        <div className="filter"><label htmlFor="zona">Zona</label><Selector id="zona" label="Zona" value={filtros.zona} onChange={(zona) => setFiltros({ zona, ciudad: "Todas", tienda: "Todas" })} options={[{ ...TODOS, label: "Todas las zonas" }, ...ZONAS.map((v) => ({ value: v, label: v }))]} className="filter-select" /></div><ChevronRight className="filter-arrow" />
        <div className="filter"><label htmlFor="ciudad">Ciudad</label><Selector id="ciudad" label="Ciudad" value={filtros.ciudad} onChange={(ciudad) => setFiltros((f) => ({ ...f, ciudad, tienda: "Todas" }))} options={[{ ...TODOS, label: "Todas las ciudades" }, ...ciudadesDisponibles(filtros.zona).map((v) => ({ value: v, label: v }))]} className="filter-select" /></div><ChevronRight className="filter-arrow" />
        <div className="filter"><label htmlFor="tienda">Tienda</label><Selector id="tienda" label="Tienda" value={filtros.tienda} onChange={(tienda) => setFiltros((f) => ({ ...f, tienda }))} options={[{ ...TODOS, label: "Todas las tiendas" }, ...tiendasDisponibles(filtros.zona, filtros.ciudad).map((t) => ({ value: t.id, label: t.nombre }))]} className="filter-select" /></div>
        <div className="data-status"><span className="status-dot" />Tabla oficial aportada · Q1</div>
      </div>

      <Kpis tiendas={tiendas} />

      {tab === "general" ? <div id="panel-general" role="tabpanel" aria-labelledby="tab-general"><div className="chart-grid"><EfficiencyMatrix tiendas={tiendas} onSelect={setDetalle} />{curvaTienda && <DemandCurve tienda={curvaTienda} tiendas={tiendas} onChange={setCurvaId} />}</div></div> : <div id="panel-plan" role="tabpanel" aria-labelledby="tab-plan" className="plan-summary"><div className="plan-summary-item"><ClipboardList className="size-6 text-warning-ink" /><div><strong>{criticas} tiendas prioritarias</strong><p>Intervención comercial y de dotación</p></div></div><div className="plan-summary-item savings"><PiggyBank className="size-6 text-success-ink" /><div><strong>{cop(k.ahorro)}</strong><p>Ahorro Meta sobre recargos</p></div></div></div>}
      {curvaTienda && <EscenariosTurnos idTienda={curvaTienda.id} anioMes={periodo} onSelectEscenario={setEscenarioActivo} />}
      
      <section className="management" aria-label="Gestión de tiendas y plan de acción">
        <div className="management-header"><div><h2 className="management-title">Gestión de tiendas y plan de acción<span>{tiendas.length}</span></h2><p className="management-description">Seguimiento de indicadores y recomendaciones por punto de venta.</p></div><Selector label="Filtrar estado de tiendas" value={estado} onChange={setEstado} options={[{ ...TODOS, label: "Todos los estados" }, ...ESTADOS.map((value) => ({ value, label: value }))]} className="chart-select state-select" /></div>
        <div className="table-wrap"><table className="stores-table"><thead><tr><th>ID tienda</th><th>Zona</th><th>Ciudad</th><th className="table-numeric">Ventas Q1 (COP)</th><th className="table-numeric">% Nómina</th><th className="table-numeric">Recargos (COP)</th><th className="table-numeric">Ahorro Meta (COP)</th><th className="table-numeric">Margen %</th><th>Estado</th><th>Acción recomendada</th></tr></thead><tbody>{tabla.map((t) => <tr key={t.id}>
          <td><div className="store-id"><span className="store-icon"><Store /></span>{t.nombre}</div></td><td>{t.zona}</td><td>{t.ciudad}</td><td className="table-numeric font-semibold">{cop(t.ventas).replace(" COP", "")}</td><td className="table-numeric">{pct(t.costoLaboralPct, 2)}</td><td className="table-numeric">{cop(t.costoExtras).replace(" COP", "")}</td><td className="table-numeric font-semibold text-success-ink">{cop(t.ahorroMeta).replace(" COP", "")}</td><td className={`table-numeric font-semibold ${t.margenPct < 22 ? "text-destructive" : "text-success-ink"}`}>{pct(t.margenPct)}</td><td><span className={`badge ${badgeEstado(t.estado)}`}><span className={`legend-dot ${puntoEstado(t.estado)}`} />{t.estado}</span></td><td><div className="action-cell"><span className="action-summary">{t.accion}</span><Button variant="plan" onClick={() => setDetalle(t)} aria-label={`Ver plan de ${t.nombre}`}>Ver plan<ArrowRight className="size-3" /></Button></div></td>
        </tr>)}</tbody></table>{tabla.length === 0 && <div className="empty-state">No hay tiendas con este estado en la selección actual.</div>}</div>
        <div className="table-footer"><span>Mostrando {tabla.length} de {geograficas.length} tiendas</span><span className="flex items-center gap-1.5"><ShieldCheck className="size-3.5" />Meta costo laboral ≤ 12,0%</span></div>
      </section>

      <footer className="page-footer"><span>© COPSERVIR · Sistema de Control de Planta y Dotación Óptima</span><span>Tabla oficial aportada · Curvas horarias simuladas · COP</span></footer>
    </main>

    <Dialog open={detalle !== null} onOpenChange={(open) => { if (!open) setDetalle(null); }}>
      <DialogContent className="max-w-lg bg-card">
        {detalle && <><DialogHeader><DialogTitle className="tracking-normal">Plan de acción · {detalle.nombre}</DialogTitle><DialogDescription>{detalle.zona} · {detalle.ciudad} · Periodo Q1</DialogDescription></DialogHeader><span className={`badge w-fit ${badgeEstado(detalle.estado)}`}>{detalle.riesgo ?? detalle.estado}</span><dl className="detail-metrics"><div><dt>Ventas Q1</dt><dd>{cop(detalle.ventas)}</dd></div><div><dt>% Nómina</dt><dd>{pct(detalle.costoLaboralPct, 2)}</dd></div><div><dt>Margen de contribución</dt><dd>{pct(detalle.margenPct)}</dd></div><div><dt>Recargos</dt><dd>{cop(detalle.costoExtras)}</dd></div><div><dt>Ahorro Meta</dt><dd>{cop(detalle.ahorroMeta)}</dd></div></dl><div className="detail-action"><h3>Acción recomendada</h3><p>{detalle.accion}</p></div><Button variant="outline" className="mt-2" onClick={() => { descargarInforme([detalle], { zona: detalle.zona, ciudad: detalle.ciudad, tienda: detalle.id }); }}><ArrowDownToLine />Descargar informe de tienda</Button></>}
      </DialogContent>
    </Dialog>
    <span role="status" className="sr-only">{descargado ? "Informe ejecutivo CSV descargado" : ""}</span>
  </>;
}
