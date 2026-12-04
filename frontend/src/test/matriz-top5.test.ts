import { describe, expect, it } from "vitest";
import { seleccionarTopMatriz } from "@/components/planta/charts";
import type { Tienda } from "@/lib/planta";

function crearTienda(id: number, estado: Tienda["estado"], margenPct: number, costoLaboralPct: number): Tienda {
  return {
    id: String(id),
    nombre: `${id} · Tienda ${id}`,
    ciudad: "Cali",
    zona: "Occidente",
    margenPct,
    costoLaboralPct,
    estado,
    horario24h: false,
  } as Tienda;
}

describe("seleccionarTopMatriz (escalabilidad a 900 tiendas)", () => {
  it("selecciona exactamente Top 5 por cada convención sobre una red de 900 tiendas", () => {
    const red: Tienda[] = [];
    for (let i = 1; i <= 600; i++) {
      red.push(crearTienda(i, "Óptimo", 23 + (i % 12), 5 + (i % 5)));
    }
    for (let i = 601; i <= 750; i++) {
      red.push(crearTienda(i, "Crítico", 10 + (i % 10), 9 + (i % 4)));
    }
    for (let i = 751; i <= 900; i++) {
      red.push(crearTienda(i, "Optimizable Malla", 24 + (i % 6), 12 + (i % 6)));
    }

    const res = seleccionarTopMatriz(red, 5);

    expect(res.totales).toEqual({ optimo: 600, critico: 150, optimizable: 150, total: 900 });
    expect(res.mostrados).toEqual({ optimo: 5, critico: 5, optimizable: 5, total: 15 });
    expect(res.visibles).toHaveLength(15);

    // Verifica orden de capas: Óptimo primero, Crítico al final (encima)
    expect(res.visibles.slice(0, 5).every((t) => t.estado === "Óptimo")).toBe(true);
    expect(res.visibles.slice(5, 10).every((t) => t.estado === "Optimizable Malla")).toBe(true);
    expect(res.visibles.slice(10, 15).every((t) => t.estado === "Crítico")).toBe(true);

    // Verifica criterio de prioridad: el primer Crítico tiene el menor margen
    const criticosTop = res.visibles.slice(10, 15);
    expect(criticosTop[0]!.margenPct).toBeLessThanOrEqual(criticosTop[4]!.margenPct);

    // Verifica criterio de prioridad: el primer Optimizable tiene el mayor costo laboral
    const optimizablesTop = res.visibles.slice(5, 10);
    expect(optimizablesTop[0]!.costoLaboralPct).toBeGreaterThanOrEqual(optimizablesTop[4]!.costoLaboralPct);
  });
});