import math
from decimal import Decimal
from sqlalchemy import text
from sqlalchemy.orm import Session

META_COSTO_LABORAL = 12.0
MARGEN_SALUDABLE = 22.0
FACTOR_CORTE_FRANJA = 0.60

ETIQUETAS_ESCENARIO = {
    "DIURNO_HABIL": "Diurno — Lunes a Sábado (Hábil)",
    "DIURNO_DYF": "Diurno — Domingos y Festivos",
    "NOCT_HABIL_A_HABIL": "Nocturno 24H — Hábil → Hábil",
    "NOCT_HABIL_A_DOMINGO": "Nocturno 24H — Sábado → Domingo",
    "NOCT_HABIL_A_FESTIVO": "Nocturno 24H — Hábil → Festivo",
    "NOCT_DOMINGO_A_HABIL": "Nocturno 24H — Domingo → Hábil",
    "NOCT_DOMINGO_A_FESTIVO": "Nocturno 24H — Domingo → Lunes Festivo",
    "NOCT_FESTIVO_A_HABIL": "Nocturno 24H — Festivo → Hábil",
}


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


def _resolver_umbral_tienda(tienda: dict, regla: str, override_cop: float | None = None) -> tuple[float, str]:
    if override_cop is not None and float(override_cop) > 0:
        return float(override_cop), "OVERRIDE_FRANJA"
    regla_u = (regla or "HABIL").upper()
    if regla_u == "DOMINICAL":
        val = float(tienda.get("venta_min_dominical") or tienda.get("venta_min_habil") or 420000.0)
        return val, str(tienda.get("origen_umbral_dyf") or "SINTETICO_PROVISIONAL")
    if regla_u == "NOCTURNA":
        val = float(tienda.get("venta_min_nocturna") or tienda.get("venta_min_habil") or 420000.0)
        return val, str(tienda.get("origen_umbral_noct") or "SINTETICO_PROVISIONAL")
    val = float(tienda.get("venta_min_habil") or 420000.0)
    return val, str(tienda.get("origen_umbral_habil") or "OFICIAL_FINANCIERO")


def listar_escenarios_tienda(db: Session, id_tienda: str):
    tienda = db.execute(
        text("""
            SELECT id_tienda, nombre_tienda, formato, es_24_horas, labora_domingo, permite_partido,
                   personas_presupuesto, venta_min_habil, venta_min_dominical, venta_min_nocturna,
                   origen_umbral_habil::text AS origen_umbral_habil,
                   origen_umbral_dyf::text AS origen_umbral_dyf,
                   origen_umbral_noct::text AS origen_umbral_noct
            FROM dim_tienda
            WHERE id_tienda = :id_tienda
        """),
        {"id_tienda": id_tienda},
    ).mappings().first()

    if not tienda:
        return None

    tienda_dict = dict(tienda)
    franjas = db.execute(
        text("""
            SELECT id_franja, tipo_servicio::text AS tipo_servicio,
                   codigo_escenario::text AS codigo_escenario,
                   tramo, hora_inicio, hora_fin, cruza_medianoche,
                   regla_venta_min::text AS regla_venta_min,
                   umbral_venta_cop_override
            FROM dim_tienda_franja_horaria
            WHERE id_tienda = :id_tienda AND activa = TRUE
            ORDER BY tipo_servicio, codigo_escenario, tramo
        """),
        {"id_tienda": id_tienda},
    ).mappings().all()

    agrupados: dict[str, dict] = {}
    for f in franjas:
        cod = f["codigo_escenario"]
        umbral_cop, origen_umbral = _resolver_umbral_tienda(
            tienda_dict, f["regla_venta_min"], f["umbral_venta_cop_override"]
        )
        h_ini, h_fin, cruza = int(f["hora_inicio"]), int(f["hora_fin"]), bool(f["cruza_medianoche"])
        horas_tramo = ((24 - h_ini) + h_fin) if cruza else (h_fin - h_ini)

        if cod not in agrupados:
            agrupados[cod] = {
                "codigo_escenario": cod,
                "nombre_escenario": ETIQUETAS_ESCENARIO.get(cod, cod),
                "tipo_servicio": f["tipo_servicio"],
                "cruza_medianoche": cruza,
                "regla_venta_min": f["regla_venta_min"],
                "umbral_venta_hora_cop": round(umbral_cop, 2),
                "origen_umbral": origen_umbral,
                "horas_operacion": 0,
                "tramos": [],
            }
        agrupados[cod]["horas_operacion"] += horas_tramo
        agrupados[cod]["tramos"].append({
            "tramo": int(f["tramo"]),
            "hora_inicio": h_ini,
            "hora_fin": h_fin,
            "etiqueta_horario": f"{h_ini:02d}:00 – {h_fin:02d}:00" + (" (+1d)" if cruza else ""),
        })

    return {
        "id_tienda": tienda_dict["id_tienda"],
        "nombre_tienda": tienda_dict["nombre_tienda"],
        "es_24_horas": bool(tienda_dict["es_24_horas"]),
        "labora_domingo": bool(tienda_dict["labora_domingo"]),
        "escenarios": list(agrupados.values()),
    }


def _construir_secuencia_horas_franjas(franjas: list[dict]) -> list[int]:
    secuencia: list[int] = []
    for f in franjas:
        h_ini, h_fin, cruza = int(f["hora_inicio"]), int(f["hora_fin"]), bool(f["cruza_medianoche"])
        horas = (list(range(h_ini, 24)) + list(range(0, h_fin))) if cruza else list(range(h_ini, h_fin))
        for h in horas:
            if h not in secuencia:
                secuencia.append(h)
    return secuencia


def obtener_curva_horaria(
    db: Session,
    id_tienda: str,
    anio_mes: str | None = None,
    codigo_escenario: str | None = None,
):
    tienda_row = db.execute(
        text("""
            SELECT id_tienda, nombre_tienda, formato, es_24_horas, labora_domingo,
                   personas_presupuesto, capacidad_tickets_hora, dotacion_minima_seguridad,
                   venta_min_habil, venta_min_dominical, venta_min_nocturna,
                   origen_umbral_habil::text AS origen_umbral_habil,
                   origen_umbral_dyf::text AS origen_umbral_dyf,
                   origen_umbral_noct::text AS origen_umbral_noct
            FROM dim_tienda
            WHERE id_tienda = :id_tienda
        """),
        {"id_tienda": id_tienda},
    ).mappings().first()

    if not tienda_row:
        return None

    tienda = dict(tienda_row)
    esc_norm = (codigo_escenario or "").strip().upper()

    # MODO CONSOLIDADO / RETROCOMPATIBLE (Fases 1 a 3 intactas)
    if not esc_norm or esc_norm == "CONSOLIDADO":
        query = """
            SELECT
                t.hora,
                AVG(t.num_tickets) AS promedio_tickets,
                AVG(t.ventas_netas_cop) AS promedio_ventas,
                MAX(t.num_tickets) AS max_tickets,
                COUNT(*) AS dias_observados,
                AVG(d.personas_reales) AS promedio_reales
            FROM fact_transacciones_horarias t
            JOIN dim_calendario c ON c.fecha = t.fecha
            LEFT JOIN fact_dotacion_real_horaria d
                ON d.id_tienda = t.id_tienda AND d.fecha = t.fecha AND d.hora = t.hora
            WHERE t.id_tienda = :id_tienda
        """
        params: dict = {"id_tienda": id_tienda}
        if anio_mes and anio_mes != "Q1":
            query += " AND c.anio_mes = :anio_mes"
            params["anio_mes"] = anio_mes
        query += " GROUP BY t.hora ORDER BY t.hora"

        agg_rows = {r["hora"]: dict(r) for r in db.execute(text(query), params).mappings().all()}
        cap = max(1, int(tienda["capacidad_tickets_hora"] or 12))
        min_dot = max(1, int(tienda["dotacion_minima_seguridad"] or 1))
        umbral_base = float(tienda["venta_min_habil"] or 420000.0)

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
                franja_sug = False
            else:
                dot_sugerida = max(min_dot, math.ceil(prom_t / cap))
                alerta = "FRANJA_VALLE" if prom_t < 5.0 else "OPERATIVA_NORMAL"
                franja_sug = alerta != "FRANJA_VALLE" and prom_v >= (umbral_base * FACTOR_CORTE_FRANJA)

            reales = (
                int(round(float(info["promedio_reales"])))
                if (info and info["promedio_reales"] is not None)
                else dot_sugerida
            )

            curva.append({
                "hora": f"{h:02d}:00",
                "hora_num": h,
                "promedio_tickets": round(prom_t, 2),
                "promedio_ventas_cop": round(prom_v, 2),
                "max_tickets": max_t,
                "dias_observados": dias_obs,
                "colaboradores_reales": reales,
                "colaboradores_sugeridos": dot_sugerida,
                "franja_sugerida": franja_sug,
                "alerta_franja": alerta,
            })

        return {
            "tienda": {
                "id_tienda": tienda["id_tienda"],
                "nombre_tienda": tienda["nombre_tienda"],
                "formato": tienda["formato"],
                "personas_presupuesto": tienda["personas_presupuesto"],
                "capacidad_tickets_hora": tienda["capacidad_tickets_hora"],
                "dotacion_minima_seguridad": tienda["dotacion_minima_seguridad"],
            },
            "escenario_aplicado": {
                "codigo_escenario": "CONSOLIDADO",
                "nombre_escenario": "Consolidado 24 horas (Todos los días)",
                "tipo_servicio": "CONSOLIDADO",
                "cruza_medianoche": False,
                "umbral_venta_hora_cop": round(umbral_base, 2),
                "origen_umbral": tienda["origen_umbral_habil"],
            },
            "curva_horaria": curva,
        }

    # MODO ESCENARIO ESPECÍFICO (DIURNO O TRANSICIÓN NOCTURNA CONTINUA D -> D+1)
    franjas_rows = db.execute(
        text("""
            SELECT tipo_servicio::text AS tipo_servicio,
                   codigo_escenario::text AS codigo_escenario,
                   tramo, hora_inicio, hora_fin, cruza_medianoche,
                   regla_venta_min::text AS regla_venta_min,
                   umbral_venta_cop_override
            FROM dim_tienda_franja_horaria
            WHERE id_tienda = :id_tienda
              AND codigo_escenario = CAST(:esc AS codigo_escenario_operativo_enum)
              AND activa = TRUE
            ORDER BY tramo
        """),
        {"id_tienda": id_tienda, "esc": esc_norm},
    ).mappings().all()

    if not franjas_rows:
        return None

    franjas = [dict(f) for f in franjas_rows]
    primera = franjas[0]
    umbral_cop, origen_umbral = _resolver_umbral_tienda(
        tienda, primera["regla_venta_min"], primera["umbral_venta_cop_override"]
    )
    secuencia_horas = _construir_secuencia_horas_franjas(franjas)
    es_nocturno = primera["tipo_servicio"] == "NOCTURNO"
    filtro_mes = "AND cal.anio_mes = :anio_mes" if (anio_mes and anio_mes != "Q1") else ""

    if not es_nocturno:
        condiciones_tramo = " OR ".join(
            f"(t.hora >= {int(f['hora_inicio'])} AND t.hora < {int(f['hora_fin'])})" for f in franjas
        )
        sql_esc = f"""
            SELECT
                t.hora,
                PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY t.num_tickets) AS mediana_tickets,
                PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY t.ventas_netas_cop) AS mediana_ventas,
                MAX(t.num_tickets) AS max_tickets,
                COUNT(*) AS dias_observados,
                PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY d.personas_reales) AS mediana_reales
            FROM vw_calendario_transiciones cal
            JOIN fact_transacciones_horarias t
                ON t.id_tienda = :id_tienda AND t.fecha = cal.fecha
            LEFT JOIN fact_dotacion_real_horaria d
                ON d.id_tienda = t.id_tienda AND d.fecha = t.fecha AND d.hora = t.hora
            WHERE cal.escenario_diurno = CAST(:esc AS codigo_escenario_operativo_enum)
              AND ({condiciones_tramo})
              {filtro_mes}
            GROUP BY t.hora
        """
    else:
        h_ini = int(primera["hora_inicio"])
        h_fin = int(primera["hora_fin"])
        sql_esc = f"""
            WITH bloque_nocturno AS (
                SELECT
                    cal.fecha AS fecha_ancla_noche,
                    t.hora,
                    t.num_tickets,
                    t.ventas_netas_cop,
                    d.personas_reales
                FROM vw_calendario_transiciones cal
                JOIN fact_transacciones_horarias t
                    ON t.id_tienda = :id_tienda
                   AND (
                        (t.fecha = cal.fecha AND t.hora >= :h_ini)
                        OR (t.fecha = cal.fecha_siguiente AND t.hora < :h_fin)
                   )
                LEFT JOIN fact_dotacion_real_horaria d
                    ON d.id_tienda = t.id_tienda AND d.fecha = t.fecha AND d.hora = t.hora
                WHERE cal.escenario_nocturno = CAST(:esc AS codigo_escenario_operativo_enum)
                  {filtro_mes}
            )
            SELECT
                hora,
                PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY num_tickets) AS mediana_tickets,
                PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY ventas_netas_cop) AS mediana_ventas,
                MAX(num_tickets) AS max_tickets,
                COUNT(*) AS dias_observados,
                PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY personas_reales) AS mediana_reales
            FROM bloque_nocturno
            GROUP BY hora
        """

    params_esc: dict = {"id_tienda": id_tienda, "esc": esc_norm}
    if es_nocturno:
        params_esc["h_ini"] = int(primera["hora_inicio"])
        params_esc["h_fin"] = int(primera["hora_fin"])
    if anio_mes and anio_mes != "Q1":
        params_esc["anio_mes"] = anio_mes

    agg_esc = {r["hora"]: dict(r) for r in db.execute(text(sql_esc), params_esc).mappings().all()}

    curva_esc = []
    ventas_bloque = 0.0
    tickets_bloque = 0.0
    horas_sugeridas_activas = 0

    for orden_idx, h in enumerate(secuencia_horas):
        info = agg_esc.get(h)
        med_t = float(info["mediana_tickets"]) if (info and info["mediana_tickets"] is not None) else 0.0
        med_v = float(info["mediana_ventas"]) if (info and info["mediana_ventas"] is not None) else 0.0
        max_t = int(info["max_tickets"]) if (info and info["max_tickets"] is not None) else 0
        dias_obs = int(info["dias_observados"]) if info else 0

        # Regla exacta de dotación contra el umbral único del escenario (fórmula app.py con corte 0.60x)
        if dias_obs == 0 or umbral_cop <= 0 or med_v < (umbral_cop * FACTOR_CORTE_FRANJA):
            personas_necesarias = 0
            franja_sugerida = False
        else:
            personas_necesarias = int(round(max(1.0, med_v / umbral_cop)))
            franja_sugerida = True

        if dias_obs == 0:
            alerta = "SIN_OPERACION"
        elif not franja_sugerida or med_t < 5.0:
            alerta = "FRANJA_VALLE"
        else:
            alerta = "OPERATIVA_NORMAL"

        personas_reales = (
            int(round(float(info["mediana_reales"])))
            if (info and info["mediana_reales"] is not None)
            else (max(1, personas_necesarias) if dias_obs > 0 else 0)
        )

        es_dia_siguiente = bool(es_nocturno and h < int(primera["hora_inicio"]))
        ventas_bloque += med_v
        tickets_bloque += med_t
        if franja_sugerida:
            horas_sugeridas_activas += 1

        curva_esc.append({
            "orden_bloque": orden_idx,
            "hora": f"{h:02d}:00",
            "hora_num": h,
            "es_dia_siguiente": es_dia_siguiente,
            "promedio_tickets": round(med_t, 2),
            "promedio_ventas_cop": round(med_v, 2),
            "max_tickets": max_t,
            "dias_observados": dias_obs,
            "colaboradores_reales": personas_reales,
            "colaboradores_sugeridos": personas_necesarias,
            "franja_sugerida": franja_sugerida,
            "alerta_franja": alerta,
        })

    return {
        "tienda": {
            "id_tienda": tienda["id_tienda"],
            "nombre_tienda": tienda["nombre_tienda"],
            "formato": tienda["formato"],
            "es_24_horas": bool(tienda["es_24_horas"]),
            "personas_presupuesto": tienda["personas_presupuesto"],
            "capacidad_tickets_hora": tienda["capacidad_tickets_hora"],
            "dotacion_minima_seguridad": tienda["dotacion_minima_seguridad"],
        },
        "escenario_aplicado": {
            "codigo_escenario": esc_norm,
            "nombre_escenario": ETIQUETAS_ESCENARIO.get(esc_norm, esc_norm),
            "tipo_servicio": primera["tipo_servicio"],
            "cruza_medianoche": bool(primera["cruza_medianoche"]),
            "regla_venta_min": primera["regla_venta_min"],
            "umbral_venta_hora_cop": round(umbral_cop, 2),
            "umbral_corte_franja_cop": round(umbral_cop * FACTOR_CORTE_FRANJA, 2),
            "origen_umbral": origen_umbral,
            "horas_bloque": len(secuencia_horas),
            "horas_sugeridas_activas": horas_sugeridas_activas,
            "venta_mediana_bloque_cop": round(ventas_bloque, 2),
            "tickets_medianos_bloque": round(tickets_bloque, 2),
        },
        "curva_horaria": curva_esc,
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
