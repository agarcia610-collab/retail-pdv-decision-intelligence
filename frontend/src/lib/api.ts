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

interface RespuestaCurvaAPI {
  tienda: {
    id_tienda: string;
    nombre_tienda: string;
    formato: string;
    personas_presupuesto: number;
  };
  curva_horaria: {
    hora: string;
    hora_num: number;
    promedio_tickets: number;
    promedio_ventas_cop: number;
    max_tickets: number;
    dias_observados: number;
    colaboradores_sugeridos: number;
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

export async function fetchCurvaTienda(idTienda: string, anioMes?: string): Promise<{ puntos: PuntoCurva[]; presupuesto: number }> {
  const url = new URL(`${API_BASE}/api/curva-horaria/${encodeURIComponent(idTienda)}`);
  if (anioMes && anioMes !== "Q1") {
    url.searchParams.set("anio_mes", anioMes);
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
      alerta: h.alerta_franja,
    })),
    presupuesto: json.tienda.personas_presupuesto,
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