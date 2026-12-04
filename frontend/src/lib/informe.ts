import {
  calcularKpis,
  cop,
  pct,
  curvaHoraria,
  META_COSTO,
  MARGEN_SALUDABLE,
  type Filtros,
  type PuntoCurva,
  type Tienda,
} from "./planta";
import type { EscenarioSeleccionado } from "@/components/planta/escenarios";

export interface OpcionesInforme {
  periodo?: string;
  fuente?: string;
  escenario?: EscenarioSeleccionado | null;
  curvasPorTienda?: Record<string, PuntoCurva[]>;
}

interface FilaHorariaExportable {
  tiendaId: string;
  hora: string;
  ventaPromHora: number;
  tickets: number;
  colaboradoresReales: number;
  colaboradoresOptimos: number;
  franjaHorarioSugerido: "SI" | "NO";
  brechaDotacion: number;
  alerta?: string;
}

const TICKET_MEDIO_RESPALDO = 28000;

function csvCell(value: string | number) {
  return `"${String(value).replaceAll('"', '""')}"`;
}

function construirFilasHorarias(tienda: Tienda, curvaBase?: PuntoCurva[]): FilaHorariaExportable[] {
  const origenCurva = curvaBase && curvaBase.length > 0 ? curvaBase : curvaHoraria(tienda);

  return origenCurva.map((p) => {
    const ext = p as PuntoCurva & {
      ventas?: number;
      personasReales?: number;
      franjaSugerida?: number | boolean;
    };

    const ventaPromHora =
      ext.ventas !== undefined
        ? Math.round(ext.ventas)
        : p.ventasProm !== undefined
          ? Math.round(p.ventasProm)
          : Math.round(p.tickets * TICKET_MEDIO_RESPALDO);

    const colaboradoresOptimos = Math.max(0, Math.round(p.optimos));
    const colaboradoresReales =
      ext.personasReales !== undefined
        ? Math.max(0, Math.round(ext.personasReales))
        : p.alerta === "FRANJA_VALLE"
          ? Math.max(1, colaboradoresOptimos + 1)
          : colaboradoresOptimos;

    const sugeridaActiva =
      typeof ext.franjaSugerida === "boolean"
        ? ext.franjaSugerida
        : typeof ext.franjaSugerida === "number"
          ? ext.franjaSugerida > 0
          : p.alerta !== "FRANJA_VALLE" && colaboradoresOptimos > 0;

    return {
      tiendaId: tienda.id,
      hora: p.hora,
      ventaPromHora,
      tickets: p.tickets,
      colaboradoresReales,
      colaboradoresOptimos,
      franjaHorarioSugerido: sugeridaActiva ? "SI" : "NO",
      brechaDotacion: colaboradoresReales - colaboradoresOptimos,
      ...(p.alerta !== undefined ? { alerta: p.alerta } : {}),
    };
  });
}

function resumirRangoHoras(horas: string[]): string {
  if (horas.length === 0) return "";
  if (horas.length === 1) return horas[0]!;
  return `${horas[0]}–${horas[horas.length - 1]} (${horas.length}h)`;
}

function construirAccionRecomendada(tienda: Tienda, filas: FilaHorariaExportable[]): string {
  const horasExceso = filas.filter((f) => f.brechaDotacion > 0).map((f) => f.hora);
  const horasValle = filas.filter((f) => f.alerta === "FRANJA_VALLE").map((f) => f.hora);
  const horasFueraSugeridaConPersonal = filas
    .filter((f) => f.franjaHorarioSugerido === "NO" && f.colaboradoresReales > 0)
    .map((f) => f.hora);

  const acciones: string[] = [];

  if (tienda.costoLaboralPct > META_COSTO) {
    const brechaCosto = (tienda.costoLaboralPct - META_COSTO).toFixed(2).replace(".", ",");
    acciones.push(
      `Nómina en ${pct(tienda.costoLaboralPct, 2)} (+${brechaCosto} pp sobre meta ≤ ${META_COSTO}%): priorizar ajuste de recargos y horas extras para liberar hasta ${cop(tienda.ahorroMeta)}.`,
    );
  }

  if (tienda.margenPct < MARGEN_SALUDABLE) {
    const brechaMargen = (MARGEN_SALUDABLE - tienda.margenPct).toFixed(1).replace(".", ",");
    acciones.push(
      `Margen en ${pct(tienda.margenPct)} (-${brechaMargen} pp bajo umbral ≥ ${MARGEN_SALUDABLE}%): revisar mix de venta y evitar sobre-dotación en horas de baja facturación.`,
    );
  }

  if (horasExceso.length > 0) {
    acciones.push(
      `Reasignar o recortar exceso de personal (reales > óptimos) en ${resumirRangoHoras(horasExceso)}; foco de ahorro estimado: ${cop(tienda.ahorroMeta)}.`,
    );
  }

  if (horasValle.length > 0 || horasFueraSugeridaConPersonal.length > 0) {
    const focoValle = horasFueraSugeridaConPersonal.length > 0 ? horasFueraSugeridaConPersonal : horasValle;
    acciones.push(
      `Evaluar recorte o cierre/ajuste de malla en franja valle ${resumirRangoHoras(focoValle)} donde la demanda no justifica la planta activa.`,
    );
  }

  if (acciones.length === 0) {
    const pico = [...filas].sort((a, b) => b.ventaPromHora - a.ventaPromHora)[0];
    const textoPico = pico ? ` Concentrar cobertura en pico ${pico.hora} (${cop(pico.ventaPromHora)}/h) y ` : " ";
    return `Operación en meta (Nómina ${pct(tienda.costoLaboralPct, 2)} ≤ ${META_COSTO}% · Margen ${pct(tienda.margenPct)} ≥ ${MARGEN_SALUDABLE}%).${textoPico}mantener franja sugerida y capturar ahorro de recargos por ${cop(tienda.ahorroMeta)}.`;
  }

  return acciones.join(" ");
}

export function generarInforme(tiendas: Tienda[], filtros: Filtros, opciones?: OpcionesInforme) {
  const k = calcularKpis(tiendas);
  const periodoTexto = opciones?.periodo && opciones.periodo !== "Q1" ? opciones.periodo : "Q1 — Enero a marzo";
  const origenTexto =
    opciones?.fuente === "PostgreSQL"
      ? "Conexión en vivo a PostgreSQL / FastAPI."
      : "Tabla oficial Q1 aportada por el usuario; sin conexión en vivo. Curvas horarias simuladas.";

  const curvasPorTienda = tiendas.map((t) => ({
    tienda: t,
    filas: construirFilasHorarias(t, opciones?.curvasPorTienda?.[t.id]),
  }));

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
    [],
    ["Indicador", "Valor"],
    ["Ventas Totales Q1", cop(k.ventas)],
    ["% Nómina", pct(k.costoLaboralPct, 2)],
    ["Meta costo laboral", `≤ ${META_COSTO.toFixed(1).replace(".", ",")}%`],
    ["Ahorro Meta", cop(k.ahorro)],
    ["Margen Ponderado", pct(k.margenPct)],
    [],
    [
      "ID Tienda",
      "Zona",
      "Ciudad",
      "Ventas COP",
      "Costo laboral COP",
      "% Nómina",
      "Recargos COP",
      "Ahorro Meta COP",
      "Margen %",
      "Estado",
      "Acción recomendada",
    ],
    ...curvasPorTienda.map(({ tienda: t, filas }) => [
      t.id,
      t.zona,
      t.ciudad,
      t.ventas,
      Math.round((t.ventas * t.costoLaboralPct) / 100),
      pct(t.costoLaboralPct, 2),
      t.costoExtras,
      t.ahorroMeta,
      pct(t.margenPct),
      t.estado,
      construirAccionRecomendada(t, filas),
    ]),
    ...bloqueEscenario,
    [],
    ["Curvas de demanda horaria — consolidadas"],
    [
      "Tienda",
      "Hora",
      "Vr. venta prom. hora",
      "Tickets",
      "Colaboradores reales",
      "Colaboradores óptimos",
      "Franja horario sugerido",
      "Brecha dotación",
    ],
    ...curvasPorTienda.flatMap(({ filas }) =>
      filas.map((f) => [
        f.tiendaId,
        f.hora,
        f.ventaPromHora,
        f.tickets,
        f.colaboradoresReales,
        f.colaboradoresOptimos,
        f.franjaHorarioSugerido,
        f.brechaDotacion,
      ]),
    ),
    ...(tiendas.some((t) => t.id === "905")
      ? [
          [],
          [
            "Alerta Tienda 905",
            "Franja crítica 02:00–05:59; ventas marginales 2,3%; causación de recargo nocturno; reducir dotación a 1–2 colaboradores.",
          ],
        ]
      : []),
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