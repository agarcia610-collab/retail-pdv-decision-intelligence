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
  puntoVenta: string;
  hora: string;
  vtaProm: number;
  facturaPromedio: number;
  personasRealesHorarias: number;
  personasNecesarias: number;
  franjaHorarioSugerido: string;
  brechaDotacion: number;
  alerta?: string;
}

interface EstiloCeldaExcel {
  font?: {
    bold?: boolean;
    sz?: number;
    color?: { rgb: string };
  };
  fill?: {
    fgColor?: { rgb: string };
  };
  alignment?: {
    horizontal?: "left" | "center" | "right";
    vertical?: "top" | "center" | "bottom";
    wrapText?: boolean;
  };
  border?: {
    top?: { style: "thin" | "medium"; color: { rgb: string } };
    bottom?: { style: "thin" | "medium"; color: { rgb: string } };
    left?: { style: "thin" | "medium"; color: { rgb: string } };
    right?: { style: "thin" | "medium"; color: { rgb: string } };
  };
  numFmt?: string;
}

type CeldaConEstilo = XLSX.CellObject & { s?: EstiloCeldaExcel };

const TICKET_MEDIO_RESPALDO = 28000;
const FORMATO_COP = '"$ "#,##0';
const FORMATO_ENTERO = "#,##0";
const FORMATO_PCT_1 = "0.0%";
const FORMATO_PCT_2 = "0.00%";

const ESTILO_TITULO: EstiloCeldaExcel = {
  font: { bold: true, sz: 13, color: { rgb: "0F172A" } },
};

const ESTILO_ENCABEZADO_TABLA: EstiloCeldaExcel = {
  font: { bold: true, sz: 10, color: { rgb: "FFFFFF" } },
  fill: { fgColor: { rgb: "1E5631" } },
  alignment: { horizontal: "center", vertical: "center", wrapText: true },
  border: {
    top: { style: "thin", color: { rgb: "CBD5E1" } },
    bottom: { style: "medium", color: { rgb: "0F172A" } },
    left: { style: "thin", color: { rgb: "CBD5E1" } },
    right: { style: "thin", color: { rgb: "CBD5E1" } },
  },
};

function estiloFilaAlterna(esPar: boolean, align: "left" | "center" | "right" = "left"): EstiloCeldaExcel {
  return {
    font: { sz: 10, color: { rgb: "1E293B" } },
    fill: { fgColor: { rgb: esPar ? "E8F5E9" : "FFFFFF" } },
    alignment: { horizontal: align, vertical: "center" },
    border: {
      top: { style: "thin", color: { rgb: "E2E8F0" } },
      bottom: { style: "thin", color: { rgb: "E2E8F0" } },
      left: { style: "thin", color: { rgb: "E2E8F0" } },
      right: { style: "thin", color: { rgb: "E2E8F0" } },
    },
  };
}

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

    const vtaProm =
      ext.ventas !== undefined
        ? Math.round(ext.ventas)
        : p.ventasProm !== undefined
          ? Math.round(p.ventasProm)
          : Math.round(p.tickets * TICKET_MEDIO_RESPALDO);

    const personasNecesarias = Math.max(0, Math.round(p.optimos));
    const personasRealesHorarias =
      ext.personasReales !== undefined
        ? Math.max(0, Math.round(ext.personasReales))
        : p.alerta === "FRANJA_VALLE"
          ? Math.max(1, personasNecesarias + 1)
          : personasNecesarias;

    const sugeridaActiva =
      typeof ext.franjaSugerida === "boolean"
        ? ext.franjaSugerida
        : typeof ext.franjaSugerida === "number"
          ? ext.franjaSugerida > 0
          : p.alerta !== "FRANJA_VALLE" && personasNecesarias > 0;

    return {
      tiendaId: tienda.id,
      puntoVenta: tienda.nombre,
      hora: p.hora,
      vtaProm,
      facturaPromedio: p.tickets,
      personasRealesHorarias,
      personasNecesarias,
      franjaHorarioSugerido: sugeridaActiva ? "☑ Sí" : "—",
      brechaDotacion: personasRealesHorarias - personasNecesarias,
      ...(p.alerta !== undefined ? { alerta: p.alerta } : {}),
    };
  });
}

function resumirRangoHoras(horas: string[]): string {
  if (horas.length === 0) return "";
  if (horas.length === 1) return `[${horas[0]}]`;
  return `[${horas[0]}–${horas[horas.length - 1]}]`;
}

function construirAccionRecomendada(tienda: Tienda, filas: FilaHorariaExportable[]): string {
  const horasExceso = filas.filter((f) => f.brechaDotacion > 0).map((f) => f.hora);
  const horasValle = filas.filter((f) => f.alerta === "FRANJA_VALLE").map((f) => f.hora);
  const horasFueraSugeridaConPersonal = filas
    .filter((f) => f.franjaHorarioSugerido === "—" && f.personasRealesHorarias > 0)
    .map((f) => f.hora);

  const acciones: string[] = [];

  if (horasExceso.length > 0) {
    const filaRef = filas.find((f) => f.brechaDotacion > 0)!;
    const picos = [...filas]
      .sort((a, b) => b.vtaProm - a.vtaProm)
      .slice(0, 2)
      .map((f) => f.hora);
    const rangoPico = picos.length > 1 ? `[${picos[0]}–${picos[1]}]` : picos[0] ? `[${picos[0]}]` : "[horas pico]";
    acciones.push(
      `Ajustar dotación en ${resumirRangoHoras(horasExceso)} donde hay ${filaRef.personasRealesHorarias} colab. reales vs. ${filaRef.personasNecesarias} óptimo; evaluar recorte o reasignación hacia picos de ${rangoPico} para capturar ahorro sobre recargos (${cop(tienda.ahorroMeta)} meta).`,
    );
  }

  if (tienda.costoLaboralPct > META_COSTO) {
    acciones.push(
      `Costo laboral en [${pct(tienda.costoLaboralPct, 2)}] sobre meta ≤ ${META_COSTO.toFixed(1).replace(".", ",")}%; revisar turnos en franja nocturna/extremo horario y concentrar cobertura en horas con franja sugerida activa.`,
    );
  }

  if (tienda.margenPct < MARGEN_SALUDABLE) {
    acciones.push(
      `Margen en [${pct(tienda.margenPct)}] bajo umbral ≥ ${MARGEN_SALUDABLE.toFixed(1).replace(".", ",")}%; priorizar mezcla de categorías de mayor margen y evitar sobre-dotación en horas de baja facturación.`,
    );
  }

  if (horasValle.length > 0 || horasFueraSugeridaConPersonal.length > 0) {
    const focoValle = horasFueraSugeridaConPersonal.length > 0 ? horasFueraSugeridaConPersonal : horasValle;
    acciones.push(
      `Evaluar ajuste o cierre en franja valle ${resumirRangoHoras(focoValle)} donde la demanda no justifica la dotación activa.`,
    );
  }

  if (acciones.length === 0) {
    return `Operación sana (Nómina ${pct(tienda.costoLaboralPct, 2)} ≤ ${META_COSTO}% · Margen ${pct(tienda.margenPct)} ≥ ${MARGEN_SALUDABLE}%); mantener dotación en franja sugerida y revisar solo aperturas/cierres de baja venta (< 15 tickets/h).`;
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
      "Cod",
      "Punto Venta",
      "Hora",
      "Vta Prom",
      "Factura_Promedio",
      "Personas_Reales_Horarias",
      "Personas_Necesarias",
      "Franja_Horario_Sugerido",
    ],
    ...curvasPorTienda.flatMap(({ filas }) =>
      filas.map((f) => [
        f.tiendaId,
        f.puntoVenta,
        f.hora,
        f.vtaProm,
        f.facturaPromedio,
        f.personasRealesHorarias,
        f.personasNecesarias,
        f.franjaHorarioSugerido,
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

function estilizarCelda(
  ws: XLSX.WorkSheet,
  colIndex: number,
  rowIndex: number,
  style: EstiloCeldaExcel,
  numFmt?: string,
) {
  const ref = XLSX.utils.encode_cell({ c: colIndex, r: rowIndex });
  const cell = ws[ref] as CeldaConEstilo | undefined;
  if (!cell) return;
  cell.s = {
    ...style,
    ...(numFmt !== undefined ? { numFmt } : {}),
  };
  if (numFmt !== undefined && typeof cell.v === "number") {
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

  const filaEncabezadoTiendas = resumenRows.length - 1;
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
    { wch: 88 },
  ];

  estilizarCelda(wsResumen, 0, 0, ESTILO_TITULO);
  for (let c = 0; c < 11; c++) {
    estilizarCelda(wsResumen, c, filaEncabezadoTiendas, ESTILO_ENCABEZADO_TABLA);
  }

  estilizarCelda(wsResumen, 1, 6, estiloFilaAlterna(false, "right"), FORMATO_COP);
  estilizarCelda(wsResumen, 1, 7, estiloFilaAlterna(true, "right"), FORMATO_PCT_2);
  estilizarCelda(wsResumen, 1, 8, estiloFilaAlterna(false, "right"), FORMATO_PCT_1);
  estilizarCelda(wsResumen, 1, 9, estiloFilaAlterna(true, "right"), FORMATO_COP);
  estilizarCelda(wsResumen, 1, 10, estiloFilaAlterna(false, "right"), FORMATO_PCT_1);

  for (let i = 0; i < curvasPorTienda.length; i++) {
    const r = inicioTablaTiendas + i;
    const esPar = i % 2 === 1;
    estilizarCelda(wsResumen, 0, r, estiloFilaAlterna(esPar, "center"));
    estilizarCelda(wsResumen, 1, r, estiloFilaAlterna(esPar, "left"));
    estilizarCelda(wsResumen, 2, r, estiloFilaAlterna(esPar, "left"));
    estilizarCelda(wsResumen, 3, r, estiloFilaAlterna(esPar, "right"), FORMATO_COP);
    estilizarCelda(wsResumen, 4, r, estiloFilaAlterna(esPar, "right"), FORMATO_COP);
    estilizarCelda(wsResumen, 5, r, estiloFilaAlterna(esPar, "right"), FORMATO_PCT_2);
    estilizarCelda(wsResumen, 6, r, estiloFilaAlterna(esPar, "right"), FORMATO_COP);
    estilizarCelda(wsResumen, 7, r, estiloFilaAlterna(esPar, "right"), FORMATO_COP);
    estilizarCelda(wsResumen, 8, r, estiloFilaAlterna(esPar, "right"), FORMATO_PCT_1);
    estilizarCelda(wsResumen, 9, r, estiloFilaAlterna(esPar, "center"));
    estilizarCelda(wsResumen, 10, r, {
      ...estiloFilaAlterna(esPar, "left"),
      alignment: { horizontal: "left", vertical: "center", wrapText: true },
    });
  }

  if (filaEncabezadoEscenario !== -1) {
    for (let c = 0; c < 9; c++) {
      estilizarCelda(wsResumen, c, filaEncabezadoEscenario, ESTILO_ENCABEZADO_TABLA);
    }
    const rEsc = filaEncabezadoEscenario + 1;
    estilizarCelda(wsResumen, 4, rEsc, estiloFilaAlterna(false, "right"), FORMATO_PCT_1);
    estilizarCelda(wsResumen, 5, rEsc, estiloFilaAlterna(false, "right"), FORMATO_COP);
    estilizarCelda(wsResumen, 6, rEsc, estiloFilaAlterna(false, "right"), FORMATO_PCT_2);
    estilizarCelda(wsResumen, 7, rEsc, estiloFilaAlterna(false, "right"), FORMATO_COP);
  }

  const curvaRows: (string | number)[][] = [
    ["COPSERVIR — Curvas de demanda horaria"],
    ["Periodo", periodoTexto, "Tienda filtro", filtros.tienda],
    [],
    [
      "Cod",
      "Punto Venta",
      "Hora",
      "Vta Prom",
      "Factura_Promedio",
      "Personas_Reales_Horarias",
      "Personas_Necesarias",
      "Franja_Horario_Sugerido",
    ],
  ];

  const filaEncabezadoCurva = 3;
  const inicioCurva = curvaRows.length;
  const todasLasFilas = curvasPorTienda.flatMap(({ filas }) => filas);
  todasLasFilas.forEach((f) => {
    curvaRows.push([
      f.tiendaId,
      f.puntoVenta,
      f.hora,
      f.vtaProm,
      f.facturaPromedio,
      f.personasRealesHorarias,
      f.personasNecesarias,
      f.franjaHorarioSugerido,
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
    { wch: 10 },
    { wch: 24 },
    { wch: 10 },
    { wch: 18 },
    { wch: 18 },
    { wch: 25 },
    { wch: 22 },
    { wch: 26 },
  ];

  estilizarCelda(wsCurva, 0, 0, ESTILO_TITULO);
  for (let c = 0; c < 8; c++) {
    estilizarCelda(wsCurva, c, filaEncabezadoCurva, ESTILO_ENCABEZADO_TABLA);
  }

  for (let i = 0; i < todasLasFilas.length; i++) {
    const r = inicioCurva + i;
    const esPar = i % 2 === 1;
    estilizarCelda(wsCurva, 0, r, estiloFilaAlterna(esPar, "center"));
    estilizarCelda(wsCurva, 1, r, estiloFilaAlterna(esPar, "left"));
    estilizarCelda(wsCurva, 2, r, estiloFilaAlterna(esPar, "center"));
    estilizarCelda(wsCurva, 3, r, estiloFilaAlterna(esPar, "right"), FORMATO_COP);
    estilizarCelda(wsCurva, 4, r, estiloFilaAlterna(esPar, "right"), FORMATO_ENTERO);
    estilizarCelda(wsCurva, 5, r, estiloFilaAlterna(esPar, "right"), FORMATO_ENTERO);
    estilizarCelda(wsCurva, 6, r, estiloFilaAlterna(esPar, "right"), FORMATO_ENTERO);
    estilizarCelda(wsCurva, 7, r, estiloFilaAlterna(esPar, "center"));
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