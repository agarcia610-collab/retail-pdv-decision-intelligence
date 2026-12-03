import { calcularKpis, cop, pct, curvaHoraria, type Filtros, type Tienda } from "./planta";
import type { EscenarioSeleccionado } from "@/components/planta/escenarios";

export interface OpcionesInforme {
  periodo?: string;
  fuente?: string;
  escenario?: EscenarioSeleccionado | null;
}

function csvCell(value: string | number) {
  return `"${String(value).replaceAll('"', '""')}"`;
}

export function generarInforme(tiendas: Tienda[], filtros: Filtros, opciones?: OpcionesInforme) {
  const k = calcularKpis(tiendas);
  const periodoTexto = opciones?.periodo && opciones.periodo !== "Q1" ? opciones.periodo : "Q1 — Enero a marzo";
  const origenTexto =
    opciones?.fuente === "PostgreSQL"
      ? "Conexión en vivo a PostgreSQL / FastAPI."
      : "Tabla oficial Q1 aportada por el usuario; sin conexión en vivo. Curvas horarias simuladas.";

  const esc = opciones?.escenario;
  const bloqueEscenario: (string | number)[][] = esc
    ? [
        [],
        ["Simulación prescriptiva seleccionada"],
        [
          "Tienda",
          "Periodo",
          "Escenario",
          "Riesgo operativo",
          "% Reducción recargos",
          "Ahorro estimado COP",
          "% Costo laboral proyectado",
          "Reducción Punto de Equilibrio COP",
          "Descripción",
        ],
        [
          `${esc.idTienda} · ${esc.nombreTienda}`,
          esc.periodo,
          esc.escenario.nombre,
          esc.escenario.riesgo_operativo,
          `${esc.escenario.reduccion_recargos_pct}%`,
          esc.escenario.ahorro_estimado_cop,
          pct(esc.escenario.pct_costo_laboral_proyectado, 2),
          esc.escenario.reduccion_punto_equilibrio_cop,
          esc.escenario.descripcion,
        ],
      ]
    : [];

  const rows: (string | number)[][] = [
    ["COPSERVIR — Informe ejecutivo de control de planta"],
    ["Periodo", periodoTexto],
    ["Origen", origenTexto],
    ["Zona", filtros.zona, "Ciudad", filtros.ciudad, "Tienda", filtros.tienda, "Estado", filtros.estado ?? "Todas"],
    [], ["Indicador", "Valor"],
    ["Ventas Totales Q1", cop(k.ventas)],
    ["% Nómina", pct(k.costoLaboralPct, 2)],
    ["Meta costo laboral", "≤ 12,0%"],
    ["Ahorro Meta", cop(k.ahorro)],
    ["Margen Ponderado", pct(k.margenPct)],
    [], ["ID Tienda", "Zona", "Ciudad", "Ventas COP", "Costo laboral COP", "% Nómina", "Recargos COP", "Ahorro Meta COP", "Margen %", "Estado", "Acción recomendada"],
    ...tiendas.map((t) => [t.id, t.zona, t.ciudad, t.ventas, Math.round(t.ventas * t.costoLaboralPct / 100), pct(t.costoLaboralPct, 2), t.costoExtras, t.ahorroMeta, pct(t.margenPct), t.estado, t.accion]),
    ...bloqueEscenario,
    [], ["Curvas de demanda horaria — simuladas"], ["Tienda", "Hora", "Tickets", "Colaboradores óptimos"],
    ...tiendas.flatMap((t) => curvaHoraria(t).map((h) => [t.id, h.hora, h.tickets, h.optimos])),
    ...(tiendas.some((t) => t.id === "905") ? [[], ["Alerta Tienda 905", "Franja crítica 02:00–05:59; ventas marginales 2,3%; causación de recargo nocturno; reducir dotación a 1–2 colaboradores."]] : []),
  ];
  return "\uFEFF" + rows.map((row) => row.map(csvCell).join(";")).join("\r\n");
}

export function descargarInforme(tiendas: Tienda[], filtros: Filtros, opciones?: OpcionesInforme) {
  const blob = new Blob([generarInforme(tiendas, filtros, opciones)], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const periodoSlug = opciones?.periodo ?? "Q1";
  link.href = url;
  link.download = `COPSERVIR_Informe_${periodoSlug}_${filtros.tienda === "Todas" ? "consolidado" : `Tienda_${filtros.tienda}`}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}