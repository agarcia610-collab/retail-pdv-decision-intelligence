import ExcelJS from "exceljs";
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
  escenarioOperativo?: string;
  umbralVentaHoraCop?: number;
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

const TICKET_MEDIO_RESPALDO = 28000;
const UMBRAL_TICKETS_MADRUGADA = 15;
const UMBRAL_VENTA_MIN_FRANJA = 400_000;

const FORMATO_COP = '"$ "#,##0';
const FORMATO_ENTERO = "#,##0";
const FORMATO_PCT_1 = "0.0%";
const FORMATO_PCT_2 = "0.00%";

const BORDE_SUAVE: Partial<ExcelJS.Borders> = {
  top: { style: "thin", color: { argb: "FFE2E8F0" } },
  bottom: { style: "thin", color: { argb: "FFE2E8F0" } },
  left: { style: "thin", color: { argb: "FFE2E8F0" } },
  right: { style: "thin", color: { argb: "FFE2E8F0" } },
};

const ESTILO_ENCABEZADO: {
  font: Partial<ExcelJS.Font>;
  fill: ExcelJS.FillPattern;
  alignment: Partial<ExcelJS.Alignment>;
  border: Partial<ExcelJS.Borders>;
} = {
  font: { bold: true, size: 10, color: { argb: "FFFFFFFF" } },
  fill: { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E5631" } },
  alignment: { horizontal: "center", vertical: "middle", wrapText: true },
  border: {
    top: { style: "thin", color: { argb: "FFCBD5E1" } },
    bottom: { style: "medium", color: { argb: "FF0F172A" } },
    left: { style: "thin", color: { argb: "FFCBD5E1" } },
    right: { style: "thin", color: { argb: "FFCBD5E1" } },
  },
};

function csvCell(value: string | number) {
  return `"${String(value).replaceAll('"', '""')}"`;
}

function esHoraMadrugada(hora: string): boolean {
  const h = Number.parseInt(hora.replace(/[^0-9]/g, ""), 10);
  return !Number.isNaN(h) && h >= 0 && h <= 5;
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

    const madrugadaBajaVenta = esHoraMadrugada(p.hora) && p.tickets < UMBRAL_TICKETS_MADRUGADA;
    const demandaSuficiente = personasNecesarias > 0 && p.tickets >= UMBRAL_TICKETS_MADRUGADA && vtaProm >= UMBRAL_VENTA_MIN_FRANJA;

    const sugeridaActiva =
      ext.franjaSugerida !== undefined
        ? typeof ext.franjaSugerida === "boolean"
          ? ext.franjaSugerida
          : ext.franjaSugerida > 0
        : p.alerta !== "FRANJA_VALLE" && !madrugadaBajaVenta && demandaSuficiente;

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
  const parseadas = horas
    .map((h) => ({ texto: h, num: Number.parseInt(h.replace(/[^0-9]/g, ""), 10) }))
    .filter((x) => !Number.isNaN(x.num))
    .sort((a, b) => a.num - b.num);

  if (parseadas.length === 0) return `[${horas.join(", ")}]`;

  const grupos: string[] = [];
  let inicio = parseadas[0]!;
  let fin = parseadas[0]!;

  for (let i = 1; i < parseadas.length; i++) {
    const actual = parseadas[i]!;
    if (actual.num === fin.num) continue;
    if (actual.num === fin.num + 1) {
      fin = actual;
    } else {
      grupos.push(inicio.num === fin.num ? inicio.texto : `${inicio.texto}–${fin.texto}`);
      inicio = actual;
      fin = actual;
    }
  }
  grupos.push(inicio.num === fin.num ? inicio.texto : `${inicio.texto}–${fin.texto}`);

  return `[${grupos.join(", ")}]`;
}

function construirAccionRecomendada(tienda: Tienda, filas: FilaHorariaExportable[]): string {
  const horasExceso = filas.filter((f) => f.brechaDotacion > 0).map((f) => f.hora);
  const horasDeficit = filas.filter((f) => f.brechaDotacion < 0).map((f) => f.hora);
  const horasValle = filas.filter((f) => f.alerta === "FRANJA_VALLE").map((f) => f.hora);
  const horasMadrugadaBajaVenta = filas
    .filter((f) => esHoraMadrugada(f.hora) && f.facturaPromedio < UMBRAL_TICKETS_MADRUGADA && f.personasRealesHorarias > 0)
    .map((f) => f.hora);
  const horasFueraSugeridaConPersonal = filas
    .filter((f) => f.franjaHorarioSugerido === "—" && f.personasRealesHorarias > 0)
    .map((f) => f.hora);

  const acciones: string[] = [];
  const prefijoEstado =
    tienda.estado === "Óptimo"
      ? "Óptimo (equilibrio financiero):"
      : `${tienda.estado}:`;

  const pctSobreRecargos =
    tienda.costoExtras > 0 && tienda.ahorroMeta > 0
      ? ` (${pct((tienda.ahorroMeta / tienda.costoExtras) * 100, 1)} de los ${cop(tienda.costoExtras)} en recargos actuales)`
      : tienda.costoExtras > 0
        ? ` (sobre ${cop(tienda.costoExtras)} en recargos actuales)`
        : "";

  const metaIntro =
    tienda.ahorroMeta > 0
      ? `para lograr ${cop(tienda.ahorroMeta)} de ahorro meta${pctSobreRecargos}, `
      : "";

  if (horasExceso.length > 0) {
    const filaRef = filas.find((f) => f.brechaDotacion > 0)!;
    const etiquetaColab = filaRef.personasRealesHorarias === 1 ? "colab. real" : "colab. reales";
    const rangoExceso = resumirRangoHoras(horasExceso);

    if (horasDeficit.length > 0) {
      const rangoDeficit = resumirRangoHoras(horasDeficit);
      acciones.push(
        `${prefijoEstado} ${metaIntro}contraste la demanda POS en ${rangoExceso} (${filaRef.personasRealesHorarias} ${etiquetaColab} vs. ${filaRef.personasNecesarias} óptimo), reasigne personal hacia horas con déficit ${rangoDeficit}, escalone descansos y entradas/salidas para contener recargos nocturnos, dominicales y festivos, y valide la cobertura horaria antes de publicar la malla.`,
      );
    } else {
      acciones.push(
        `${prefijoEstado} ${metaIntro}contraste la demanda POS en ${rangoExceso} (${filaRef.personasRealesHorarias} ${etiquetaColab} vs. ${filaRef.personasNecesarias} óptimo; sin déficit en horas pico), recorte o desplace la apertura/cierre de turno en esas horas de baja venta, ajuste descansos y entradas/salidas para contener recargos nocturnos, dominicales y festivos, y valide que la cobertura horaria quede íntegra antes de publicar la malla.`,
      );
    }
  } else if (horasDeficit.length > 0) {
    acciones.push(
      `${prefijoEstado} ${metaIntro}refuerce personal en ${resumirRangoHoras(horasDeficit)} desplazando traslapes desde horas de menor tráfico para cubrir picos de demanda sin generar horas extras ni deteriorar el nivel de servicio.`,
    );
  } else if (tienda.estado === "Optimizable Malla" || tienda.ahorroMeta > 0) {
    const franjaRef =
      horasMadrugadaBajaVenta.length > 0
        ? resumirRangoHoras(horasMadrugadaBajaVenta)
        : horasFueraSugeridaConPersonal.length > 0
          ? resumirRangoHoras(horasFueraSugeridaConPersonal)
          : horasValle.length > 0
            ? resumirRangoHoras(horasValle)
            : "[horas valle/extremo horario]";
    acciones.push(
      `${prefijoEstado} ${metaIntro}audite la demanda POS en ${franjaRef}, reduzca o reasigne personal en horas bajo umbral/valle hacia franjas de mayor venta, ajuste inicio/cierre de turnos y descansos para contener recargos nocturnos, dominicales, festivos y extras, y valide cobertura en la curva horaria antes de publicar la malla.`,
    );
  }

  if (tienda.costoLaboralPct > META_COSTO) {
    acciones.push(
      `Costo laboral en [${pct(tienda.costoLaboralPct, 2)}] sobre meta ≤ ${META_COSTO.toFixed(1).replace(".", ",")}%; priorice turnos dentro de la franja sugerida activa y restrinja extensiones de jornada en extremo horario.`,
    );
  }

  if (tienda.margenPct < MARGEN_SALUDABLE) {
    acciones.push(
      `Margen en [${pct(tienda.margenPct)}] bajo umbral ≥ ${MARGEN_SALUDABLE.toFixed(1).replace(".", ",")}%; impulse mezcla de categorías de mayor margen y evite exceso de personal en horas de baja facturación.`,
    );
  }

  if (acciones.length === 0) {
    return `Operación sana (Nómina ${pct(tienda.costoLaboralPct, 2)} ≤ ${META_COSTO}% · Margen ${pct(tienda.margenPct)} ≥ ${MARGEN_SALUDABLE}%); mantenga el personal alineado a la franja sugerida, controle aperturas/cierres de baja venta (< 15 tickets/h) y preserve la programación actual de descansos para evitar recargos adicionales.`;
  }

  return acciones.join(" ");
}

export function generarAccionRecomendadaTienda(tienda: Tienda, curvaBase?: PuntoCurva[]): string {
  const filas = construirFilasHorarias(tienda, curvaBase);
  return construirAccionRecomendada(tienda, filas);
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

function aplicarEstiloFila(
  ws: ExcelJS.Worksheet,
  rowNumber: number,
  colCount: number,
  options: {
    esEncabezado?: boolean;
    esPar?: boolean;
    alineaciones?: Record<number, "left" | "center" | "right">;
    formatos?: Record<number, string>;
    wrapCols?: number[];
  },
) {
  const row = ws.getRow(rowNumber);
  row.height = options.esEncabezado ? 24 : 20;

  for (let c = 1; c <= colCount; c++) {
    const cell = row.getCell(c);
    if (options.esEncabezado) {
      cell.font = ESTILO_ENCABEZADO.font;
      cell.fill = ESTILO_ENCABEZADO.fill;
      cell.alignment = ESTILO_ENCABEZADO.alignment;
      cell.border = ESTILO_ENCABEZADO.border;
    } else {
      const fillArgb = options.esPar ? "FFE8F5E9" : "FFFFFFFF";
      const align = options.alineaciones?.[c] ?? "left";
      const wrap = options.wrapCols?.includes(c) ?? false;
      cell.font = { size: 10, color: { argb: "FF1E293B" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: fillArgb } };
      cell.alignment = { horizontal: align, vertical: "middle", wrapText: wrap };
      cell.border = BORDE_SUAVE;
      if (options.formatos?.[c] && typeof cell.value === "number") {
        cell.numFmt = options.formatos[c]!;
      }
    }
  }
}

export async function generarLibroExcel(
  tiendas: Tienda[],
  filtros: Filtros,
  opciones?: OpcionesInforme,
): Promise<ExcelJS.Workbook> {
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

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "COPSERVIR Decision Intelligence";
  workbook.created = new Date();

  // --- Hoja 1: Resumen y Tiendas ---
  const wsResumen = workbook.addWorksheet("Resumen y Tiendas");
  wsResumen.columns = [
    { width: 16 },
    { width: 22 },
    { width: 18 },
    { width: 18 },
    { width: 18 },
    { width: 13 },
    { width: 17 },
    { width: 18 },
    { width: 13 },
    { width: 20 },
    { width: 92 },
  ];

  wsResumen.addRow(["COPSERVIR — Informe ejecutivo de control de planta"]).font = {
    bold: true,
    size: 13,
    color: { argb: "FF0F172A" },
  };
  wsResumen.addRow(["Periodo", periodoTexto]);
  wsResumen.addRow(["Origen", origenTexto]);
  wsResumen.addRow(["Zona", filtros.zona, "Ciudad", filtros.ciudad, "Tienda", filtros.tienda, "Estado", filtros.estado ?? "Todas"]);
  wsResumen.addRow([]);

  wsResumen.addRow(["Indicador", "Valor"]);
  aplicarEstiloFila(wsResumen, 6, 2, { esEncabezado: true });

  const kpiRows: [string, number, string][] = [
    ["Ventas Totales", k.ventas, FORMATO_COP],
    ["% Nómina", k.costoLaboralPct / 100, FORMATO_PCT_2],
    ["Meta costo laboral", META_COSTO / 100, FORMATO_PCT_1],
    ["Ahorro Meta", k.ahorro, FORMATO_COP],
    ["Margen Ponderado", k.margenPct / 100, FORMATO_PCT_1],
  ];

  kpiRows.forEach(([label, val, numFmt], idx) => {
    const rNum = 7 + idx;
    wsResumen.addRow([label, val]);
    aplicarEstiloFila(wsResumen, rNum, 2, {
      esPar: idx % 2 === 1,
      alineaciones: { 1: "left", 2: "right" },
      formatos: { 2: numFmt },
    });
  });

  wsResumen.addRow([]);
  wsResumen.addRow([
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
  ]);
  const filaEncabezadoTiendas = wsResumen.rowCount;
  aplicarEstiloFila(wsResumen, filaEncabezadoTiendas, 11, { esEncabezado: true });

  curvasPorTienda.forEach(({ tienda: t, filas }, idx) => {
    const rNum = filaEncabezadoTiendas + 1 + idx;
    wsResumen.addRow([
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
    aplicarEstiloFila(wsResumen, rNum, 11, {
      esPar: idx % 2 === 1,
      alineaciones: {
        1: "center",
        2: "left",
        3: "left",
        4: "right",
        5: "right",
        6: "right",
        7: "right",
        8: "right",
        9: "right",
        10: "center",
        11: "left",
      },
      formatos: {
        4: FORMATO_COP,
        5: FORMATO_COP,
        6: FORMATO_PCT_2,
        7: FORMATO_COP,
        8: FORMATO_COP,
        9: FORMATO_PCT_1,
      },
      wrapCols: [11],
    });
    wsResumen.getRow(rNum).height = 34;
  });

  const esc = opciones?.escenario;
  if (esc) {
    wsResumen.addRow([]);
    wsResumen.addRow(["Simulación prescriptiva seleccionada"]).font = {
      bold: true,
      size: 11,
      color: { argb: "FF0F172A" },
    };
    wsResumen.addRow([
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
    const rHeadEsc = wsResumen.rowCount;
    aplicarEstiloFila(wsResumen, rHeadEsc, 9, { esEncabezado: true });

    wsResumen.addRow([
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
    aplicarEstiloFila(wsResumen, rHeadEsc + 1, 9, {
      esPar: false,
      alineaciones: { 5: "right", 6: "right", 7: "right", 8: "right", 9: "left" },
      formatos: { 5: FORMATO_PCT_1, 6: FORMATO_COP, 7: FORMATO_PCT_2, 8: FORMATO_COP },
      wrapCols: [9],
    });
  }

  // --- Hoja 2: Curva Horaria ---
  const wsCurva = workbook.addWorksheet("Curva Horaria");
  wsCurva.columns = [
    { width: 10 },
    { width: 26 },
    { width: 10 },
    { width: 18 },
    { width: 18 },
    { width: 25 },
    { width: 22 },
    { width: 26 },
  ];

  wsCurva.addRow(["COPSERVIR — Curvas de demanda horaria"]).font = {
    bold: true,
    size: 13,
    color: { argb: "FF0F172A" },
  };
  wsCurva.addRow([
    "Periodo",
    periodoTexto,
    "Tienda filtro",
    filtros.tienda,
    ...(opciones?.escenarioOperativo ? ["Escenario", opciones.escenarioOperativo] : []),
    ...(opciones?.umbralVentaHoraCop !== undefined ? ["Umbral/h (COP)", opciones.umbralVentaHoraCop] : []),
  ]);
  wsCurva.addRow([]);
  wsCurva.addRow([
    "Cod",
    "Punto Venta",
    "Hora",
    "Vta Prom",
    "Factura_Promedio",
    "Personas_Reales_Horarias",
    "Personas_Necesarias",
    "Franja_Horario_Sugerido",
  ]);
  const filaEncabezadoCurva = wsCurva.rowCount;
  aplicarEstiloFila(wsCurva, filaEncabezadoCurva, 8, { esEncabezado: true });

  const todasLasFilas = curvasPorTienda.flatMap(({ filas }) => filas);
  todasLasFilas.forEach((f, idx) => {
    const rNum = filaEncabezadoCurva + 1 + idx;
    wsCurva.addRow([
      f.tiendaId,
      f.puntoVenta,
      f.hora,
      f.vtaProm,
      f.facturaPromedio,
      f.personasRealesHorarias,
      f.personasNecesarias,
      f.franjaHorarioSugerido,
    ]);
    aplicarEstiloFila(wsCurva, rNum, 8, {
      esPar: idx % 2 === 1,
      alineaciones: {
        1: "center",
        2: "left",
        3: "center",
        4: "right",
        5: "right",
        6: "right",
        7: "right",
        8: "center",
      },
      formatos: {
        4: FORMATO_COP,
        5: FORMATO_ENTERO,
        6: FORMATO_ENTERO,
        7: FORMATO_ENTERO,
      },
    });
  });

  if (tiendas.some((t) => t.id === "905")) {
    wsCurva.addRow([]);
    wsCurva.addRow([
      "Alerta Tienda 905",
      "Franja crítica 02:00–05:59; ventas marginales 2,3%; causación de recargo nocturno; reducir dotación a 1–2 colaboradores.",
    ]);
  }

  return workbook;
}

export async function descargarInformeExcel(tiendas: Tienda[], filtros: Filtros, opciones?: OpcionesInforme) {
  const workbook = await generarLibroExcel(tiendas, filtros, opciones);
  const buffer = await workbook.xlsx.writeBuffer();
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