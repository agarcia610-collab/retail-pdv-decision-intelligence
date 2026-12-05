from decimal import Decimal
from fastapi import FastAPI, Depends, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.engine.analitica_pdv import (
    obtener_matriz_consolidada,
    listar_escenarios_tienda,
    obtener_curva_horaria,
    simular_reduccion_recargos,
    simular_escenarios_turnos,
)

app = FastAPI(
    title="Retail PDV Decision Intelligence API",
    version="0.4.0",
    description="Motor analítico multi-escenario (diurno y 6 transiciones nocturnas 24H), curva horaria y simulación.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:8080", "http://localhost:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/salud")
def salud_api(db: Session = Depends(get_db)):
    tiendas_count = db.execute(text("SELECT COUNT(*) FROM dim_tienda")).scalar()
    return {"estado": "ok", "base_datos": "retail_pdv", "tiendas_registradas": tiendas_count}


@app.get("/api/tiendas")
def listar_tiendas(db: Session = Depends(get_db)):
    rows = db.execute(
        text("""
            SELECT d.id_tienda, d.nombre_tienda, c.nombre_ciudad AS ciudad,
                   z.nombre_zona AS zona, d.formato, d.es_24_horas, d.labora_domingo,
                   d.personas_presupuesto, d.venta_min_habil, d.venta_min_dominical, d.venta_min_nocturna,
                   d.origen_umbral_dyf::text AS origen_umbral_dyf,
                   d.origen_umbral_noct::text AS origen_umbral_noct
            FROM dim_tienda d
            JOIN dim_ciudad c ON c.id_ciudad = d.id_ciudad
            JOIN dim_zona z ON z.id_zona = c.id_zona
            WHERE d.id_tienda IN ('45', '179', '551', '800', '905')
            ORDER BY d.id_tienda
        """)
    ).mappings().all()
    return {"tiendas": [dict(r) for r in rows]}


@app.get("/api/tiendas/{id_tienda}/escenarios-operativos")
def endpoint_escenarios_operativos(id_tienda: str, db: Session = Depends(get_db)):
    resultado = listar_escenarios_tienda(db, id_tienda=id_tienda)
    if not resultado:
        raise HTTPException(status_code=404, detail=f"Tienda '{id_tienda}' no encontrada")
    return resultado


@app.get("/api/matriz-estrategica")
def endpoint_matriz_estrategica(
    anio_mes: str | None = Query(default=None, description="Ej: 2026-01 o Q1"),
    id_tienda: str | None = Query(default=None, description="Ej: 905"),
    db: Session = Depends(get_db),
):
    datos = obtener_matriz_consolidada(db, anio_mes=anio_mes, id_tienda=id_tienda)
    return {"registros": datos}


@app.get("/api/curva-horaria/{id_tienda}")
def endpoint_curva_horaria(
    id_tienda: str,
    anio_mes: str | None = Query(default=None, description="Ej: 2026-02 o Q1"),
    escenario: str | None = Query(
        default=None,
        description="CONSOLIDADO o uno de los 8 códigos: DIURNO_HABIL, DIURNO_DYF, NOCT_*",
    ),
    db: Session = Depends(get_db),
):
    try:
        resultado = obtener_curva_horaria(
            db, id_tienda=id_tienda, anio_mes=anio_mes, codigo_escenario=escenario
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Escenario o parámetro inválido: {exc}") from exc

    if not resultado:
        raise HTTPException(
            status_code=404,
            detail=f"Tienda '{id_tienda}' o escenario '{escenario}' no configurado para este punto de venta",
        )
    return resultado


@app.get("/api/simulacion-recargos/{id_tienda}")
def endpoint_simulacion_recargos(
    id_tienda: str,
    reduccion_pct: Decimal = Query(default=Decimal("25.0"), ge=0, le=100),
    db: Session = Depends(get_db),
):
    resultado = simular_reduccion_recargos(db, id_tienda=id_tienda, porcentaje_reduccion=reduccion_pct)
    if not resultado:
        raise HTTPException(status_code=404, detail=f"Sin datos financieros para tienda '{id_tienda}'")
    return resultado


@app.get("/api/escenarios-turnos/{id_tienda}")
def endpoint_escenarios_turnos(
    id_tienda: str,
    anio_mes: str | None = Query(default=None, description="Ej: 2026-01 o Q1"),
    db: Session = Depends(get_db),
):
    resultado = simular_escenarios_turnos(db, id_tienda=id_tienda, anio_mes=anio_mes)
    if not resultado:
        raise HTTPException(status_code=404, detail=f"Sin datos para simular escenarios en tienda '{id_tienda}'")
    return resultado
