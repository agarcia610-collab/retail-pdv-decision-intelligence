import { describe, expect, it } from "vitest";
import { TIENDAS, ZONAS, calcularKpis, cop, pct, filtrarTiendas, ciudadesDisponibles, tiendasDisponibles, curvaHoraria, participacionFranja, META_COSTO, MARGEN_SALUDABLE } from "@/lib/planta";
import { generarInforme } from "@/lib/informe";

const OFICIALES = [
  { id: "45", zona: "ZONA CARTAGENA", ciudad: "Cartagena", ventas: 870460834, costoLaboralPct: 7.43, costoExtras: 18461435, ahorroMeta: 4615358, margenPct: 32.9, estado: "Óptimo" },
  { id: "179", zona: "ZONA BARRANQUILLA", ciudad: "Malambo", ventas: 196326249, costoLaboralPct: 8.51, costoExtras: 4784295, ahorroMeta: 1196073, margenPct: 27.5, estado: "Óptimo" },
  { id: "551", zona: "ZONA ORIENTE", ciudad: "Cucuta", ventas: 661663287, costoLaboralPct: 7.12, costoExtras: 7827811, ahorroMeta: 1956952, margenPct: 31.2, estado: "Óptimo" },
  { id: "800", zona: "ZONA CALI NORTE", ciudad: "Zarzal", ventas: 280906690, costoLaboralPct: 6.8, costoExtras: 5201899, ahorroMeta: 1300474, margenPct: 25.8, estado: "Óptimo" },
  { id: "905", zona: "ZONA CALI SUR", ciudad: "Cali", ventas: 1398783852, costoLaboralPct: 7.14, costoExtras: 44009072, ahorroMeta: 11002268, margenPct: 30.9, estado: "Optimizable Malla" },
];

describe.each(OFICIALES)("Tabla oficial Q1 — Tienda $id", (oficial) => {
  const t = TIENDAS.find((t) => t.id === oficial.id);
  it("zona oficial", () => expect(t?.zona).toBe(oficial.zona));
  it("ciudad oficial", () => expect(t?.ciudad).toBe(oficial.ciudad));
  it("ventas auditadas", () => expect(t?.ventas).toBe(oficial.ventas));
  it("porcentaje de nómina", () => expect(t?.costoLaboralPct).toBe(oficial.costoLaboralPct));
  it("recargos", () => expect(t?.costoExtras).toBe(oficial.costoExtras));
  it("Ahorro Meta explícito, sin redondear recargos", () => expect(t?.ahorroMeta).toBe(oficial.ahorroMeta));
  it("margen oficial", () => expect(t?.margenPct).toBe(oficial.margenPct));
  it("estado oficial", () => expect(t?.estado).toBe(oficial.estado));
  it("filtrar por zona recalcula KPIs solo para esa tienda", () => {
    const k = calcularKpis(filtrarTiendas({ zona: oficial.zona, ciudad: "Todas", tienda: "Todas" }));
    expect(k.ventas).toBe(oficial.ventas);
    expect(k.costoLaboralPct).toBeCloseTo(oficial.costoLaboralPct, 8);
    expect(k.ahorro).toBe(oficial.ahorroMeta);
    expect(k.margenPct).toBeCloseTo(oficial.margenPct, 8);
  });
  it("zona limita ciudad y tienda", () => {
    expect(ciudadesDisponibles(oficial.zona)).toEqual([oficial.ciudad]);
    expect(tiendasDisponibles(oficial.zona, oficial.ciudad).map((t) => t.id)).toEqual([oficial.id]);
  });
});

describe("KPIs oficiales consolidados Q1", () => {
  const k = calcularKpis(TIENDAS);
  it("ventas totales", () => expect(cop(k.ventas)).toBe("$3.408.140.912 COP"));
  it("nómina ponderada por ventas", () => expect(k.costoLaboralPct).toBeCloseTo(7.261080399345295, 10));
  it("cumple meta ≤ 12%", () => expect(k.cumpleMeta).toBe(true));
  it("suma de Ahorro Meta", () => expect(k.ahorro).toBe(20071125));
  it("margen ponderado", () => expect(k.margenPct).toBeCloseTo(30.852844463990866, 10));
  it("selección vacía no produce NaN", () => expect(calcularKpis([])).toEqual({ ventas: 0, costoLaboralPct: 0, margenPct: 0, ahorro: 0, puntoEquilibrio: 0, cumpleMeta: true }));
});

describe("Filtros oficiales", () => {
  it("cinco zonas oficiales, sin las zonas simuladas", () => expect(ZONAS).toEqual(["ZONA CARTAGENA", "ZONA BARRANQUILLA", "ZONA ORIENTE", "ZONA CALI NORTE", "ZONA CALI SUR"]));
  it("Todas las ciudades oficiales", () => expect(ciudadesDisponibles("Todas")).toEqual(["Cartagena", "Malambo", "Cucuta", "Zarzal", "Cali"]));
  it("Cali devuelve únicamente Tienda 905", () => expect(filtrarTiendas({ zona: "Todas", ciudad: "Cali", tienda: "Todas" }).map((t) => t.id)).toEqual(["905"]));
  it("estado Optimizable Malla mantiene 905 y sus KPIs", () => {
    const tiendas = filtrarTiendas({ zona: "Todas", ciudad: "Todas", tienda: "Todas", estado: "Optimizable Malla" });
    expect(tiendas.map((t) => t.id)).toEqual(["905"]);
    expect(calcularKpis(tiendas).ahorro).toBe(11002268);
  });
  it("estado Crítico devuelve vacío en Q1 real (todas sobre margen saludable)", () => expect(filtrarTiendas({ zona: "Todas", ciudad: "Todas", tienda: "Todas", estado: "Crítico" }).map((t) => t.id)).toEqual([]));
});

describe("Reglas estratégicas", () => {
  it("meta costo 12%", () => expect(META_COSTO).toBe(12));
  it("margen saludable 22%", () => expect(MARGEN_SALUDABLE).toBe(22));
  it("Tienda 905 opera 24 horas", () => expect(TIENDAS.find((t) => t.id === "905")?.horario24h).toBe(true));
  it("Tienda 905: ventas marginales 0,7% de 02:00 a 05:59", () => {
    const tienda = TIENDAS.find((t) => t.id === "905");
    if (!tienda) throw new Error("Tienda 905 ausente");
    expect(pct(participacionFranja(curvaHoraria(tienda), 2, 5))).toBe("0,7%");
  });
  it("Tienda 905: dotación de 1–2 colaboradores en franja crítica", () => {
    const tienda = TIENDAS.find((t) => t.id === "905");
    if (!tienda) throw new Error("Tienda 905 ausente");
    curvaHoraria(tienda).slice(2, 6).forEach((h) => {
      expect(h.optimos).toBeGreaterThanOrEqual(1);
      expect(h.optimos).toBeLessThanOrEqual(2);
    });
  });
});

describe("Informe oficial filtrado", () => {
  it("exporta métricas exactas de 179, no cifras simuladas ni Ahorro Meta redondeado", () => {
    const filtros = { zona: "ZONA BARRANQUILLA", ciudad: "Malambo", tienda: "179" };
    const informe = generarInforme(filtrarTiendas(filtros), filtros);
    const rows = informe.split("\r\n").map((r) => r.split(";").map((v) => v.replace(/^"|"$/g, "")));
    const row = rows.find((r) => r[0] === "179" && r[1] === "ZONA BARRANQUILLA");
    expect(row?.[3]).toBe("196326249");
    expect(row?.[5]).toBe("8,51%");
    expect(row?.[6]).toBe("4784295");
    expect(row?.[7]).toBe("1196073");
    expect(rows.some((r) => r[0] === "905")).toBe(false);
  });
});