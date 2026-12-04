import * as XLSX from "xlsx";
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
const FORMATO_COP = '"$ "#,##0';
const FORMATO_ENTERO = "#,##0";
const FORMATO_PCT_1 = "0.0%";
const FORMATO_PCT_2 = "0.00%";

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

function nombreArchivoInforme(filtros: Filtros, opciones: OpcionesInforme | undefined, extension: "csv" | "xlsx") {
  const periodoSlug = opciones?.periodo ?? "Q1";
  const alcance = filtros.tienda === "Todas" ? "consolidado" : `Tienda_${filtros.tienda}`;
  return `COPSERVIR_Informe_${periodoSlug}_${alcance}.${extension}`;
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

function aplicarFormatoCelda(ws: XLSX.WorkSheet, colIndex: number, rowIndex: number, numFmt: string) {
  const ref = XLSX.utils.encode_cell({ c: colIndex, r: rowIndex });
  const cell = ws[ref];
  if (cell && typeof cell.v === "number") {
    cell.z = numFmt;
  }
}

export function generarLibroExcel(tiendas: Tienda[], filtros: Filtros, opciones?: OpcionesInforme): XLSX.WorkBook {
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

  const resumenRows: (string | number)[][] = [
    ["COPSERVIR — Informe ejecutivo de control de planta"],
    ["Periodo", periodoTexto],
    ["Origen", origenTexto],
    ["Zona", filtros.zona, "Ciudad", filtros.ciudad, "Tienda", filtros.tienda, "Estado", filtros.estado ?? "Todas"],
    [],
    ["Indicador", "Valor"],
    ["Ventas Totales", k.ventas],
    ["% Nómina", k.costoLaboralPct / 100],
    ["Meta costo laboral", META_COSTO / 100],
    ["Ahorro Meta", k.ahorro],
    ["Margen Ponderado", k.margenPct / 100],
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
  ];

  const inicioTablaTiendas = resumenRows.length;
  curvasPorTienda.forEach(({ tienda: t, filas }) => {
    resumenRows.push([
      t.id,
      t.zona,
      t.ciudad,
      t.ventas,
      Math.round((t.ventas * t.costoLaboralPct) / 100),
      t.costoLaboralPct / 100,
      t.costoExtras,
      t.ahorroMeta,
      t.margenPct / 100,
      t.estado,
      construirAccionRecomendada(t, filas),
    ]);
  });

  const esc = opciones?.escenario;
  let filaEncabezadoEscenario = -1;
  if (esc) {
    resumenRows.push([]);
    resumenRows.push(["Simulación prescriptiva seleccionada"]);
    filaEncabezadoEscenario = resumenRows.length;
    resumenRows.push([
      "Tienda",
      "Periodo",
      "Escenario",
      "Riesgo operativo",
      "% Reducción recargos",
      "Ahorro estimado COP",
      "% Costo laboral proyectado",
      "Reducción Punto de Equilibrio COP",
      "Descripción",
    ]);
    resumenRows.push([
      `${esc.idTienda} · ${esc.nombreTienda}`,
      esc.periodo,
      esc.escenario.nombre,
      esc.escenario.riesgo_operativo,
      esc.escenario.reduccion_recargos_pct / 100,
      esc.escenario.ahorro_estimado_cop,
      esc.escenario.pct_costo_laboral_proyectado / 100,
      esc.escenario.reduccion_punto_equilibrio_cop,
      esc.escenario.descripcion,
    ]);
  }

  const wsResumen = XLSX.utils.aoa_to_sheet(resumenRows);
  wsResumen["!cols"] = [
    { wch: 18 },
    { wch: 22 },
    { wch: 18 },
    { wch: 18 },
    { wch: 18 },
    { wch: 13 },
    { wch: 17 },
    { wch: 18 },
    { wch: 13 },
    { wch: 18 },
    { wch: 78 },
  ];

  // Formatos en bloque de KPIs (filas 6..10 en índice 0-based, columna 1)
  aplicarFormatoCelda(wsResumen, 1, 6, FORMATO_COP);
  aplicarFormatoCelda(wsResumen, 1, 7, FORMATO_PCT_2);
  aplicarFormatoCelda(wsResumen, 1, 8, FORMATO_PCT_1);
  aplicarFormatoCelda(wsResumen, 1, 9, FORMATO_COP);
  aplicarFormatoCelda(wsResumen, 1, 10, FORMATO_PCT_1);

  // Formatos en tabla de tiendas
  for (let i = 0; i < curvasPorTienda.length; i++) {
    const r = inicioTablaTiendas + i;
    aplicarFormatoCelda(wsResumen, 3, r, FORMATO_COP);
    aplicarFormatoCelda(wsResumen, 4, r, FORMATO_COP);
    aplicarFormatoCelda(wsResumen, 5, r, FORMATO_PCT_2);
    aplicarFormatoCelda(wsResumen, 6, r, FORMATO_COP);
    aplicarFormatoCelda(wsResumen, 7, r, FORMATO_COP);
    aplicarFormatoCelda(wsResumen, 8, r, FORMATO_PCT_1);
  }

  // Formatos en bloque de simulación prescriptiva
  if (filaEncabezadoEscenario !== -1) {
    const rEsc = filaEncabezadoEscenario + 1;
    aplicarFormatoCelda(wsResumen, 4, rEsc, FORMATO_PCT_1);
    aplicarFormatoCelda(wsResumen, 5, rEsc, FORMATO_COP);
    aplicarFormatoCelda(wsResumen, 6, rEsc, FORMATO_PCT_2);
    aplicarFormatoCelda(wsResumen, 7, rEsc, FORMATO_COP);
  }

  const curvaRows: (string | number)[][] = [
    ["COPSERVIR — Curvas de demanda horaria"],
    ["Periodo", periodoTexto, "Tienda filtro", filtros.tienda],
    [],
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
  ];

  const inicioCurva = curvaRows.length;
  const todasLasFilas = curvasPorTienda.flatMap(({ filas }) => filas);
  todasLasFilas.forEach((f) => {
    curvaRows.push([
      f.tiendaId,
      f.hora,
      f.ventaPromHora,
      f.tickets,
      f.colaboradoresReales,
      f.colaboradoresOptimos,
      f.franjaHorarioSugerido,
      f.brechaDotacion,
    ]);
  });

  if (tiendas.some((t) => t.id === "905")) {
    curvaRows.push([]);
    curvaRows.push([
      "Alerta Tienda 905",
      "Franja crítica 02:00–05:59; ventas marginales 2,3%; causación de recargo nocturno; reducir dotación a 1–2 colaboradores.",
    ]);
  }

  const wsCurva = XLSX.utils.aoa_to_sheet(curvaRows);
  wsCurva["!cols"] = [
    { wch: 14 },
    { wch: 12 },
    { wch: 22 },
    { wch: 12 },
    { wch: 22 },
    { wch: 22 },
    { wch: 24 },
    { wch: 18 },
  ];

  for (let i = 0; i < todasLasFilas.length; i++) {
    const r = inicioCurva + i;
    aplicarFormatoCelda(wsCurva, 2, r, FORMATO_COP);
    aplicarFormatoCelda(wsCurva, 3, r, FORMATO_ENTERO);
    aplicarFormatoCelda(wsCurva, 4, r, FORMATO_ENTERO);
    aplicarFormatoCelda(wsCurva, 5, r, FORMATO_ENTERO);
    aplicarFormatoCelda(wsCurva, 7, r, "+#,##0;-#,##0;0");
  }

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, wsResumen, "Resumen y Tiendas");
  XLSX.utils.book_append_sheet(wb, wsCurva, "Curva Horaria");
  return wb;
}

export function descargarInformeExcel(tiendas: Tienda[], filtros: Filtros, opciones?: OpcionesInforme) {
  const wb = generarLibroExcel(tiendas, filtros, opciones);
  const buffer = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = nombreArchivoInforme(filtros, opciones, "xlsx");
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function descargarInforme(tiendas: Tienda[], filtros: Filtros, opciones?: OpcionesInforme) {
  const blob = new Blob([generarInforme(tiendas, filtros, opciones)], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = nombreArchivoInforme(filtros, opciones, "csv");
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}