export type Zona = "ZONA CARTAGENA" | "ZONA BARRANQUILLA" | "ZONA ORIENTE" | "ZONA CALI NORTE" | "ZONA CALI SUR" | string;
export type Estado = "Óptimo" | "Crítico" | "Optimizable Malla";

export interface Tienda {
  id: string;
  nombre: string;
  zona: Zona;
  ciudad: string;
  ventas: number;
  costoLaboralPct: number;
  margenPct: number;
  costoExtras: number;
  ahorroMeta: number;
  puntoEquilibrio?: number;
  formato?: string;
  personasPresupuesto?: number;
  estado: Estado;
  riesgo?: string;
  accion: string;
  horario24h: boolean;
}

export interface PuntoCurva {
  hora: string;
  tickets: number;
  optimos: number;
  ventasProm?: number;
  personasReales?: number;
  franjaSugerida?: number;
  esDiaSiguiente?: boolean;
  alerta?: string;
}

export const META_COSTO = 12;
export const MARGEN_SALUDABLE = 22;
export const PCT_AHORRO_EXTRAS = 0.25;

export const TIENDAS: Tienda[] = [
  { id: "45", nombre: "Cartagena 11", zona: "ZONA CARTAGENA", ciudad: "Cartagena", ventas: 870_460_834, costoLaboralPct: 7.43, margenPct: 32.9, costoExtras: 18_461_435, ahorroMeta: 4_615_358, estado: "Óptimo", accion: "Formalizar planta base y ajustar cierre valle.", horario24h: false },
  { id: "179", nombre: "Malambo 1", zona: "ZONA BARRANQUILLA", ciudad: "Malambo", ventas: 196_326_249, costoLaboralPct: 8.51, margenPct: 27.5, costoExtras: 4_784_295, ahorroMeta: 1_196_073, estado: "Óptimo", accion: "Adelantar cierre 1 hora en franja valle.", horario24h: false },
  { id: "551", nombre: "Cucuta 1", zona: "ZONA ORIENTE", ciudad: "Cucuta", ventas: 661_663_287, costoLaboralPct: 7.12, margenPct: 31.2, costoExtras: 7_827_811, ahorroMeta: 1_956_952, estado: "Óptimo", accion: "Formalizar dotación base a 7 colaboradores.", horario24h: false },
  { id: "800", nombre: "Plus 1 Zarzal", zona: "ZONA CALI NORTE", ciudad: "Zarzal", ventas: 280_906_690, costoLaboralPct: 6.80, margenPct: 25.8, costoExtras: 5_201_899, ahorroMeta: 1_300_474, estado: "Óptimo", accion: "Vigilar mix RX/OTC y cobertura en aperturas/cierres.", horario24h: false },
  { id: "905", nombre: "Plus 13 Cali", zona: "ZONA CALI SUR", ciudad: "Cali", ventas: 1_398_783_852, costoLaboralPct: 7.14, margenPct: 30.9, costoExtras: 44_009_072, ahorroMeta: 11_002_268, estado: "Optimizable Malla", riesgo: "Optimizable Malla", accion: "Reducir dotación de madrugada (02:00-06:00) a 1-2 colaboradores.", horario24h: true },
];

export const ZONAS = ["ZONA CARTAGENA", "ZONA BARRANQUILLA", "ZONA ORIENTE", "ZONA CALI NORTE", "ZONA CALI SUR"] as const;

export const ESTADOS: Estado[] = ["Óptimo", "Crítico", "Optimizable Malla"];
export const badgeEstado = (estado: Estado) => estado === "Óptimo" ? "badge-success" : estado === "Crítico" ? "badge-danger" : "badge-warning";
export const puntoEstado = (estado: Estado) => estado === "Óptimo" ? "" : estado === "Crítico" ? "danger" : "warning";

export interface Filtros {
  zona: string;
  ciudad: string;
  tienda: string;
  estado?: string;
}

export function filtrarTiendas(f: Filtros, tiendas: Tienda[] = TIENDAS): Tienda[] {
  return tiendas.filter(
    (t) =>
      (f.zona === "Todas" || t.zona === f.zona) &&
      (f.ciudad === "Todas" || t.ciudad === f.ciudad) &&
      (f.tienda === "Todas" || t.id === f.tienda) &&
      (!f.estado || f.estado === "Todas" || t.estado === f.estado),
  );
}

export function ciudadesDisponibles(zona: string, base: Tienda[] = TIENDAS): string[] {
  return [...new Set(base.filter((t) => zona === "Todas" || t.zona === zona).map((t) => t.ciudad))];
}

export function tiendasDisponibles(zona: string, ciudad: string, base: Tienda[] = TIENDAS): Tienda[] {
  return filtrarTiendas({ zona, ciudad, tienda: "Todas" }, base);
}

export function calcularKpis(tiendas: Tienda[]) {
  const ventas = tiendas.reduce((s, t) => s + t.ventas, 0);
  const pond = (k: "costoLaboralPct" | "margenPct") =>
    ventas === 0 ? 0 : tiendas.reduce((s, t) => s + t.ventas * t[k], 0) / ventas;
  const ahorro = tiendas.reduce((s, t) => s + t.ahorroMeta, 0);
  const puntoEquilibrio = tiendas.reduce((s, t) => s + (t.puntoEquilibrio ?? 0), 0);
  const costoLaboralPct = pond("costoLaboralPct");
  return { ventas, costoLaboralPct, margenPct: pond("margenPct"), ahorro, puntoEquilibrio, cumpleMeta: costoLaboralPct <= META_COSTO };
}

const PERFIL = [3, 2, 1, 1, 1, 2, 10, 22, 34, 42, 48, 52, 58, 55, 46, 44, 48, 56, 64, 60, 46, 30, 16, 7];

function semilla(id: string) {
  return id.split("").reduce((s, c) => s + c.charCodeAt(0), 0);
}

export function curvaHoraria(t: Tienda): PuntoCurva[] {
  const escala = t.ventas / 200_000_000;
  const s = semilla(t.id);
  const curva = PERFIL.map((w, h) => {
    const abierta = t.horario24h || (h >= 6 && h <= 22);
    const ruido = 1 + (((s * (h + 3)) % 13) - 6) / 60;
    const tickets = abierta ? Math.round(w * escala * ruido) : 0;
    const optimos = abierta ? Math.max(1, Math.min(9, Math.ceil(tickets / 28))) : 0;
    return { hora: `${String(h).padStart(2, "0")}h`, tickets, optimos };
  });
  return curva;
}

export function participacionFranja(curva: { tickets: number }[], desde: number, hasta: number) {
  const total = curva.reduce((s, c) => s + c.tickets, 0);
  const franja = curva.slice(desde, hasta + 1).reduce((s, c) => s + c.tickets, 0);
  return total === 0 ? 0 : (franja / total) * 100;
}

export const cop = (n: number) => `$${Math.round(n).toLocaleString("es-CO")} COP`;
export const pct = (n: number, decimales = 1) => `${n.toLocaleString("es-CO", { minimumFractionDigits: decimales, maximumFractionDigits: decimales })}%`;
