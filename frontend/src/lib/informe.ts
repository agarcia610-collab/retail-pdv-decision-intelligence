import { calcularKpis, cop, pct, curvaHoraria, type Filtros, type Tienda } from "./planta";

function csvCell(value: string | number) {
  return `"${String(value).replaceAll('"', '""')}"`;
}

export function generarInforme(tiendas: Tienda[], filtros: Filtros) {
  const k = calcularKpis(tiendas);
  const rows: (string | number)[][] = [
    ["COPSERVIR — Informe ejecutivo de control de planta"],
    ["Periodo", "Q1 — Enero a marzo"],
    ["Origen", "Tabla oficial Q1 aportada por el usuario; sin conexión en vivo. Curvas horarias simuladas."],
    ["Zona", filtros.zona, "Ciudad", filtros.ciudad, "Tienda", filtros.tienda, "Estado", filtros.estado ?? "Todas"],
    [], ["Indicador", "Valor"],
    ["Ventas Totales Q1", cop(k.ventas)],
    ["% Nómina", pct(k.costoLaboralPct, 2)],
    ["Meta costo laboral", "≤ 12,0%"],
    ["Ahorro Meta", cop(k.ahorro)],
    ["Margen Ponderado", pct(k.margenPct)],
    [], ["ID Tienda", "Zona", "Ciudad", "Ventas COP", "Costo laboral COP", "% Nómina", "Recargos COP", "Ahorro Meta COP", "Margen %", "Estado", "Acción recomendada"],
    ...tiendas.map((t) => [t.id, t.zona, t.ciudad, t.ventas, Math.round(t.ventas * t.costoLaboralPct / 100), pct(t.costoLaboralPct, 2), t.costoExtras, t.ahorroMeta, pct(t.margenPct), t.estado, t.accion]),
    [], ["Curvas de demanda horaria — simuladas"], ["Tienda", "Hora", "Tickets", "Colaboradores óptimos"],
    ...tiendas.flatMap((t) => curvaHoraria(t).map((h) => [t.id, h.hora, h.tickets, h.optimos])),
    ...(tiendas.some((t) => t.id === "905") ? [[], ["Alerta Tienda 905", "Franja crítica 02:00–05:59; ventas marginales 2,3%; causación de recargo nocturno; reducir dotación a 1–2 colaboradores."]] : []),
  ];
  return "\uFEFF" + rows.map((row) => row.map(csvCell).join(";")).join("\r\n");
}

export function descargarInforme(tiendas: Tienda[], filtros: Filtros) {
  const blob = new Blob([generarInforme(tiendas, filtros)], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `COPSERVIR_Informe_Q1_${filtros.tienda === "Todas" ? "consolidado" : `Tienda_${filtros.tienda}`}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
