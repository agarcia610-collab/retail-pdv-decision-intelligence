import type { Estado, PuntoCurva, Tienda } from "./planta";

const API_BASE = import.meta.env["VITE_API_URL"] ?? "http://localhost:8000";

interface RegistroMatrizAPI {
  id_tienda: string;
  nombre_tienda: string;
  nombre_ciudad: string;
  nombre_zona: string;
  formato: string;
  horario_24h: boolean;
  ventas_pos_cop: number;
  costo_recargos_cop: number;
  pct_costo_laboral: number;
  potencial_ahorro_25pct_recargos_cop: number;
  margen_ponderado_pct: number;
  punto_equilibrio_cop: number;
  estado: Estado;
  riesgo: string | null;
  accion_recomendada: string;
}

export interface EscenarioAplicadoAPI {
  codigo_escenario: string;
  nombre_escenario: string;
  tipo_servicio: string;
  cruza_medianoche: boolean;
  regla_venta_min?: string;
  umbral_venta_hora_cop: number;
  umbral_corte_franja_cop?: number;
  origen_umbral: string;
  horas_bloque?: number;
  horas_sugeridas_activas?: number;
  venta_mediana_bloque_cop?: number;
  tickets_medianos_bloque?: number;
}

export interface EscenarioOperativo {
  codigo_escenario: string;
  nombre_escenario: string;
  tipo_servicio: "DIURNO" | "NOCTURNO";
  cruza_medianoche: boolean;
  regla_venta_min: string;
  umbral_venta_hora_cop: number;
  origen_umbral: string;
  horas_operacion: number;
  tramos: {
    tramo: number;
    hora_inicio: number;
    hora_fin: number;
    etiqueta_horario: string;
  }[];
}

export interface RespuestaEscenariosOperativosAPI {
  id_tienda: string;
  nombre_tienda: string;
  es_24_horas: boolean;
  labora_domingo: boolean;
  escenarios: EscenarioOperativo[];
}

interface RespuestaCurvaAPI {
  tienda: {
    id_tienda: string;
    nombre_tienda: string;
    formato: string;
    personas_presupuesto: number;
  };
  escenario_aplicado?: EscenarioAplicadoAPI;
  curva_horaria: {
    hora: string;
    hora_num: number;
    es_dia_siguiente?: boolean;
    promedio_tickets: number;
    promedio_ventas_cop: number;
    max_tickets: number;
    dias_observados: number;
    colaboradores_reales?: number;
    colaboradores_sugeridos: number;
    franja_sugerida?: boolean;
    alerta_franja: string;
  }[];
}

export async function fetchTiendasMatriz(anioMes?: string): Promise<Tienda[]> {
  const url = new URL(`${API_BASE}/api/matriz-estrategica`);
  if (anioMes && anioMes !== "Q1") {
    url.searchParams.set("anio_mes", anioMes);
  }

  const res = await fetch(url.toString());
  if (!res.ok) throw new Error(`Error HTTP ${res.status}`);
  const json = (await res.json()) as { registros: RegistroMatrizAPI[] };

  return json.registros.map((r) => ({
    id: r.id_tienda,
    nombre: `${r.id_tienda} · ${r.nombre_tienda}`,
    zona: r.nombre_zona,
    ciudad: r.nombre_ciudad,
    formato: r.formato,
    ventas: r.ventas_pos_cop,
    costoLaboralPct: r.pct_costo_laboral,
    margenPct: r.margen_ponderado_pct,
    costoExtras: r.costo_recargos_cop,
    ahorroMeta: r.potencial_ahorro_25pct_recargos_cop,
    puntoEquilibrio: r.punto_equilibrio_cop,
    horario24h: r.horario_24h,
    estado: r.estado,
    ...(r.riesgo ? { riesgo: r.riesgo } : {}),
    accion: r.accion_recomendada,
  }));
}

export async function fetchEscenariosOperativosTienda(
  idTienda: string,
): Promise<RespuestaEscenariosOperativosAPI> {
  const url = `${API_BASE}/api/tiendas/${encodeURIComponent(idTienda)}/escenarios-operativos`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Error HTTP ${res.status}`);
  return (await res.json()) as RespuestaEscenariosOperativosAPI;
}

export async function fetchCurvaTienda(
  idTienda: string,
  anioMes?: string,
  escenario?: string,
): Promise<{ puntos: PuntoCurva[]; presupuesto: number; escenarioAplicado?: EscenarioAplicadoAPI }> {
  const url = new URL(`${API_BASE}/api/curva-horaria/${encodeURIComponent(idTienda)}`);
  if (anioMes && anioMes !== "Q1") {
    url.searchParams.set("anio_mes", anioMes);
  }
  if (escenario && escenario !== "CONSOLIDADO") {
    url.searchParams.set("escenario", escenario);
  }

  const res = await fetch(url.toString());
  if (!res.ok) throw new Error(`Error HTTP ${res.status}`);
  const json = (await res.json()) as RespuestaCurvaAPI;

  return {
    puntos: json.curva_horaria.map((h) => ({
      hora: `${String(h.hora_num).padStart(2, "0")}h`,
      tickets: Number(h.promedio_tickets.toFixed(1)),
      optimos: h.colaboradores_sugeridos,
      ventasProm: Math.round(h.promedio_ventas_cop),
      ...(h.colaboradores_reales !== undefined ? { personasReales: h.colaboradores_reales } : {}),
      ...(h.franja_sugerida !== undefined ? { franjaSugerida: h.franja_sugerida ? 1 : 0 } : {}),
      ...(h.es_dia_siguiente !== undefined ? { esDiaSiguiente: h.es_dia_siguiente } : {}),
      alerta: h.alerta_franja,
    })),
    presupuesto: json.tienda.personas_presupuesto,
    ...(json.escenario_aplicado ? { escenarioAplicado: json.escenario_aplicado } : {}),
  };
}

export interface EscenarioTurno {
  id: string;
  nombre: string;
  recomendado: boolean;
  riesgo_operativo: string;
  reduccion_recargos_pct: number;
  ahorro_estimado_cop: number;
  costo_laboral_proyectado_cop: number;
  pct_costo_laboral_proyectado: number;
  punto_equilibrio_proyectado_cop: number;
  reduccion_punto_equilibrio_cop: number;
  descripcion: string;
}

export interface RespuestaEscenariosAPI {
  id_tienda: string;
  nombre_tienda: string;
  formato: string;
  horario_24h: boolean;
  periodo: string;
  linea_base: {
    ventas_pos_cop: number;
    costo_laboral_cop: number;
    costo_recargos_cop: number;
    pct_costo_laboral: number;
    punto_equilibrio_cop: number;
    horas_valle_detectadas: number;
    franjas_valle: string[];
    horas_madrugada_activas: number;
  };
  escenarios: EscenarioTurno[];
}

export async function fetchEscenariosTienda(idTienda: string, anioMes?: string): Promise<RespuestaEscenariosAPI> {
  const url = new URL(`${API_BASE}/api/escenarios-turnos/${encodeURIComponent(idTienda)}`);
  if (anioMes && anioMes !== "Q1") {
    url.searchParams.set("anio_mes", anioMes);
  }

  const res = await fetch(url.toString());
  if (!res.ok) throw new Error(`Error HTTP ${res.status}`);
  return (await res.json()) as RespuestaEscenariosAPI;
}
