import math
from decimal import Decimal
from sqlalchemy import text
from sqlalchemy.orm import Session

META_COSTO_LABORAL = 12.0
MARGEN_SALUDABLE = 22.0


def obtener_matriz_estrategica(db: Session, anio_mes: str | None = None, id_tienda: str | None = None):
    query = """
        SELECT
            id_tienda,
            nombre_tienda,
            nombre_ciudad,
            nombre_zona,
            formato,
            anio_mes,
            tickets_mes,
            ventas_pos_cop,
            costo_ordinario_cop,
            costo_recargos_cop,
            costo_laboral_cop,
            pct_costo_laboral,
            potencial_ahorro_25pct_recargos_cop,
            margen_ponderado_pct,
            gastos_fijos_totales_cop,
            punto_equilibrio_cop,
            cuadrante_estrategico
        FROM mv_matriz_estrategica_mensual
        WHERE 1=1
    """
    params = {}
    if anio_mes and anio_mes != "Q1":
        query += " AND anio_mes = :anio_mes"
        params["anio_mes"] = anio_mes
    if id_tienda:
        query += " AND id_tienda = :id_tienda"
        params["id_tienda"] = id_tienda
    query += " ORDER BY id_tienda, anio_mes"

    rows = db.execute(text(query), params).mappings().all()
    return [dict(r) for r in rows]


def _derivar_diagnostico(
    id_tienda: str,
    formato: str,
    costo_pct: float,
    margen_pct: float,
    recargos_cop: float,
    ventas_cop: float,
    pe_cop: float,
):
    es_24h = formato == "24H" or id_tienda == "905"
    peso_recargos = (recargos_cop / ventas_cop * 100.0) if ventas_cop > 0 else 0.0

    if margen_pct < MARGEN_SALUDABLE or (pe_cop > 0 and ventas_cop < pe_cop):
        return (
            "Crítico",
            "Riesgo Comercial",
            "Impulsar mix de venta (RX/OTC) y revisar cobertura base frente a punto de equilibrio.",
        )
    if costo_pct > META_COSTO_LABORAL or (es_24h and peso_recargos >= 2.5):
        accion = (
            "Reasignar dotación de madrugada (02:00–06:00) a 1–2 personas para recortar recargos nocturnos."
            if es_24h
            else "Ajustar turnos de apertura/cierre en franjas valle (< 5 tickets/hora)."
        )
        return ("Optimizable Malla", "Optimizable Malla", accion)

    return (
        "Óptimo",
        None,
        "Tienda en equilibrio financiero; validar turnos sugeridos en horas valle de extremo horario.",
    )


def obtener_matriz_consolidada(db: Session, anio_mes: str | None = None, id_tienda: str | None = None):
    rows = obtener_matriz_estrategica(db, anio_mes=anio_mes, id_tienda=id_tienda)

    agrupado: dict[str, list[dict]] = {}
    for r in rows:
        agrupado.setdefault(r["id_tienda"], []).append(r)

    resultado = []
    for tid, filas in agrupado.items():
        base = filas[0]
        ventas = sum(float(x["ventas_pos_cop"] or 0) for x in filas)
        nomina = sum(float(x["costo_laboral_cop"] or 0) for x in filas)
        recargos = sum(float(x["costo_recargos_cop"] or 0) for x in filas)
        ahorro = sum(float(x["potencial_ahorro_25pct_recargos_cop"] or 0) for x in filas)
        gastos_fijos = sum(float(x["gastos_fijos_totales_cop"] or 0) for x in filas)
        tickets = sum(int(x["tickets_mes"] or 0) for x in filas)

        margen_pct = (
            sum(float(x["ventas_pos_cop"] or 0) * float(x["margen_ponderado_pct"] or 0) for x in filas) / ventas
            if ventas > 0
            else 0.0
        )
        costo_pct = (nomina / ventas * 100.0) if ventas > 0 else 0.0
        punto_equilibrio = ((nomina + gastos_fijos) / (margen_pct / 100.0)) if margen_pct > 0 else 0.0
        formato = base["formato"] or "DIURNO"
        horario_24h = formato == "24H" or tid == "905"

        estado, riesgo, accion = _derivar_diagnostico(
            tid, formato, costo_pct, margen_pct, recargos, ventas, punto_equilibrio
        )

        resultado.append({
            "id_tienda": tid,
            "nombre_tienda": base["nombre_tienda"],
            "nombre_ciudad": base["nombre_ciudad"],
            "nombre_zona": base["nombre_zona"],
            "formato": formato,
            "horario_24h": horario_24h,
            "tickets_periodo": tickets,
            "ventas_pos_cop": round(ventas, 2),
            "costo_recargos_cop": round(recargos, 2),
            "costo_laboral_cop": round(nomina, 2),
            "pct_costo_laboral": round(costo_pct, 2),
            "potencial_ahorro_25pct_recargos_cop": round(ahorro, 2),
            "margen_ponderado_pct": round(margen_pct, 2),
            "punto_equilibrio_cop": round(punto_equilibrio, 2),
            "estado": estado,
            "riesgo": riesgo,
            "accion_recomendada": accion,
        })

    return resultado


def obtener_curva_horaria(db: Session, id_tienda: str, anio_mes: str | None = None):
    tienda = db.execute(
        text("""
            SELECT id_tienda, nombre_tienda, formato, personas_presupuesto,
                   capacidad_tickets_hora, dotacion_minima_seguridad
            FROM dim_tienda
            WHERE id_tienda = :id_tienda
        """),
        {"id_tienda": id_tienda},
    ).mappings().first()

    if not tienda:
        return None

    query = """
        SELECT
            t.hora,
            AVG(t.num_tickets) AS promedio_tickets,
            AVG(t.ventas_netas_cop) AS promedio_ventas,
            MAX(t.num_tickets) AS max_tickets,
            COUNT(*) AS dias_observados
        FROM fact_transacciones_horarias t
        JOIN dim_calendario c ON c.fecha = t.fecha
        WHERE t.id_tienda = :id_tienda
    """
    params = {"id_tienda": id_tienda}
    if anio_mes and anio_mes != "Q1":
        query += " AND c.anio_mes = :anio_mes"
        params["anio_mes"] = anio_mes
    query += " GROUP BY t.hora ORDER BY t.hora"

    agg_rows = {r["hora"]: dict(r) for r in db.execute(text(query), params).mappings().all()}
    cap = max(1, int(tienda["capacidad_tickets_hora"] or 12))
    min_dot = max(1, int(tienda["dotacion_minima_seguridad"] or 1))

    curva = []
    for h in range(24):
        info = agg_rows.get(h)
        prom_t = float(info["promedio_tickets"]) if info else 0.0
        prom_v = float(info["promedio_ventas"]) if info else 0.0
        max_t = int(info["max_tickets"]) if info else 0
        dias_obs = int(info["dias_observados"]) if info else 0

        if dias_obs == 0:
            dot_sugerida = 0
            alerta = "SIN_OPERACION"
        else:
            dot_sugerida = max(min_dot, math.ceil(prom_t / cap))
            alerta = "FRANJA_VALLE" if prom_t < 5.0 else "OPERATIVA_NORMAL"

        curva.append({
            "hora": f"{h:02d}:00",
            "hora_num": h,
            "promedio_tickets": round(prom_t, 2),
            "promedio_ventas_cop": round(prom_v, 2),
            "max_tickets": max_t,
            "dias_observados": dias_obs,
            "colaboradores_sugeridos": dot_sugerida,
            "alerta_franja": alerta,
        })

    return {
        "tienda": dict(tienda),
        "curva_horaria": curva,
    }


def simular_reduccion_recargos(db: Session, id_tienda: str, porcentaje_reduccion: Decimal = Decimal("25.0")):
    rows = obtener_matriz_estrategica(db, id_tienda=id_tienda)
    if not rows:
        return None

    factor = porcentaje_reduccion / Decimal("100.0")
    detalle = []
    ahorro_total = Decimal("0.00")

    for r in rows:
        recargos = Decimal(str(r["costo_recargos_cop"] or 0))
        costo_orig = Decimal(str(r["costo_laboral_cop"] or 0))
        ventas = Decimal(str(r["ventas_pos_cop"] or 0))
        ahorro = (recargos * factor).quantize(Decimal("0.01"))
        costo_sim = costo_orig - ahorro
        pct_sim = ((costo_sim / ventas) * Decimal("100.0")).quantize(Decimal("0.01")) if ventas > 0 else Decimal("0.00")
        ahorro_total += ahorro
        detalle.append({
            "anio_mes": r["anio_mes"],
            "costo_laboral_actual_cop": float(costo_orig),
            "ahorro_estimado_cop": float(ahorro),
            "costo_laboral_simulado_cop": float(costo_sim),
            "pct_costo_laboral_actual": float(r["pct_costo_laboral"] or 0),
            "pct_costo_laboral_simulado": float(pct_sim),
        })

    return {
        "id_tienda": id_tienda,
        "porcentaje_reduccion": float(porcentaje_reduccion),
        "ahorro_acumulado_cop": float(ahorro_total),
        "periodos": detalle,
    }
