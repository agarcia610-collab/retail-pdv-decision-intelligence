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

def simular_escenarios_turnos(db: Session, id_tienda: str, anio_mes: str | None = None):
    matriz = obtener_matriz_consolidada(db, anio_mes=anio_mes, id_tienda=id_tienda)
    curva_data = obtener_curva_horaria(db, id_tienda=id_tienda, anio_mes=anio_mes)
    if not matriz or not curva_data:
        return None

    t = matriz[0]
    curva = curva_data["curva_horaria"]
    horas_valle = [h["hora"] for h in curva if h["alerta_franja"] == "FRANJA_VALLE"]
    horas_madrugada = [h for h in curva if 2 <= h["hora_num"] <= 5 and h["dias_observados"] > 0]

    ventas = float(t["ventas_pos_cop"])
    nomina = float(t["costo_laboral_cop"])
    recargos = float(t["costo_recargos_cop"])
    margen_pct = float(t["margen_ponderado_pct"])
    pe_actual = float(t["punto_equilibrio_cop"])
    gastos_fijos_est = max(0.0, (pe_actual * (margen_pct / 100.0)) - nomina) if margen_pct > 0 else 0.0
    es_24h = bool(t["horario_24h"])

    definiciones = [
        {
            "id": "conservador",
            "nombre": "Conservador",
            "reduccion_recargos_pct": 15.0,
            "riesgo_operativo": "Bajo",
            "recomendado": False,
            "descripcion": "Ajuste puntual en franjas valle (< 5 tkt/h) manteniendo la dotación mínima actual.",
        },
        {
            "id": "balanceado",
            "nombre": "Balanceado (Recomendado)",
            "reduccion_recargos_pct": 25.0,
            "riesgo_operativo": "Controlado",
            "recomendado": True,
            "descripcion": (
                "Reasignar dotación de madrugada (02:00–05:59) a 1–2 personas y alinear turnos a 12 tkt/h."
                if es_24h
                else "Alinear apertura/cierre a la curva de 12 tkt/h eliminando solapamientos en horas valle."
            ),
        },
        {
            "id": "agresivo",
            "nombre": "Agresivo",
            "reduccion_recargos_pct": 40.0 if es_24h else 35.0,
            "riesgo_operativo": "Medio-Alto",
            "recomendado": False,
            "descripcion": (
                "Recorte máximo de recargos nocturnos/festivos y evaluación de cierre parcial en madrugada."
                if es_24h
                else "Optimización máxima de extremos horarios y reconfiguración total de malla de turnos."
            ),
        },
    ]

    escenarios = []
    for d in definiciones:
        ahorro = round(recargos * (d["reduccion_recargos_pct"] / 100.0), 2)
        nomina_proy = round(max(0.0, nomina - ahorro), 2)
        pct_laboral_proy = round((nomina_proy / ventas) * 100.0, 2) if ventas > 0 else 0.0
        pe_proy = round((nomina_proy + gastos_fijos_est) / (margen_pct / 100.0), 2) if margen_pct > 0 else 0.0

        escenarios.append({
            "id": d["id"],
            "nombre": d["nombre"],
            "recomendado": d["recomendado"],
            "riesgo_operativo": d["riesgo_operativo"],
            "reduccion_recargos_pct": d["reduccion_recargos_pct"],
            "ahorro_estimado_cop": ahorro,
            "costo_laboral_proyectado_cop": nomina_proy,
            "pct_costo_laboral_proyectado": pct_laboral_proy,
            "punto_equilibrio_proyectado_cop": pe_proy,
            "reduccion_punto_equilibrio_cop": round(pe_actual - pe_proy, 2),
            "descripcion": d["descripcion"],
        })

    return {
        "id_tienda": t["id_tienda"],
        "nombre_tienda": t["nombre_tienda"],
        "formato": t["formato"],
        "horario_24h": es_24h,
        "periodo": anio_mes or "Q1",
        "linea_base": {
            "ventas_pos_cop": ventas,
            "costo_laboral_cop": nomina,
            "costo_recargos_cop": recargos,
            "pct_costo_laboral": t["pct_costo_laboral"],
            "punto_equilibrio_cop": pe_actual,
            "horas_valle_detectadas": len(horas_valle),
            "franjas_valle": horas_valle,
            "horas_madrugada_activas": len(horas_madrugada),
        },
        "escenarios": escenarios,
    }