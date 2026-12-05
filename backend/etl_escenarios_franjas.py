import os
from pathlib import Path
import pandas as pd
from dotenv import load_dotenv
from sqlalchemy import create_engine, text, URL

BASE_DIR = Path(__file__).resolve().parent
PROJECT_DIR = BASE_DIR.parent
load_dotenv(PROJECT_DIR / ".env", override=True)


def construir_engine():
    if all(os.getenv(k) for k in ("DB_HOST", "DB_PORT", "DB_NAME", "DB_USER", "DB_PASSWORD")):
        url = URL.create(
            drivername="postgresql+psycopg2",
            username=os.getenv("DB_USER"),
            password=os.getenv("DB_PASSWORD"),
            host=os.getenv("DB_HOST"),
            port=int(os.getenv("DB_PORT", "5432")),
            database=os.getenv("DB_NAME"),
        )
        return create_engine(url, pool_pre_ping=True)
    db_url = os.getenv(
        "DATABASE_URL",
        "postgresql+psycopg2://app_backend_user:.Ae.Sa.2615@/retail_pdv?host=/var/run/postgresql",
    )
    return create_engine(db_url, pool_pre_ping=True)


def a_bool(val) -> bool:
    return str(val).strip().upper() in ("SI", "SÍ", "TRUE", "1", "YES")


def ejecutar():
    engine = construir_engine()
    sql_path = BASE_DIR / "sql" / "02_migracion_escenarios_franjas.sql"
    sql_script = sql_path.read_text(encoding="utf-8")

    print("1. Verificando estructura SQL 02 instalada en PostgreSQL...")
    with engine.connect() as chk:
        chk.execute(text("SELECT 1 FROM dim_tienda_franja_horaria LIMIT 1"))

    param_csv = BASE_DIR / "datos" / "parametros_operativos_tiendas.csv"
    franjas_csv = BASE_DIR / "datos" / "tienda_franjas_horarias.csv"

    with engine.begin() as conn:
        tiendas_db = set(
            r[0] for r in conn.execute(text("SELECT id_tienda FROM dim_tienda")).fetchall()
        )

        if param_csv.exists():
            df_p = pd.read_csv(param_csv, dtype=str).fillna("")
            actualizadas = 0
            for _, r in df_p.iterrows():
                tid = r["id_tienda"].strip()
                if tid not in tiendas_db:
                    continue
                es_24 = a_bool(r["es_24_horas"])
                lab_dom = a_bool(r["labora_domingo"])
                perm_part = a_bool(r["permite_partido"])
                v_hab = float(r["venta_min_habil"] or 420000)
                if v_hab <= 0:
                    raise ValueError(f"QA Error: Tienda {tid} tiene venta_min_habil <= 0")
                # Regla provisional 1.00x cuando viene vacío o en cero pero aplica el servicio
                v_dom_raw = float(r["venta_min_dominical"] or 0)
                v_noc_raw = float(r["venta_min_nocturna"] or 0)
                v_dom = (v_hab * 1.00) if (lab_dom and v_dom_raw <= 0) else (v_dom_raw if lab_dom else 0.0)
                v_noc = (v_hab * 1.00) if (es_24 and v_noc_raw <= 0) else (v_noc_raw if es_24 else 0.0)

                orig_dyf = (r.get("origen_umbral_dyf") or "").strip() or ("SINTETICO_PROVISIONAL" if lab_dom else "NO_APLICA")
                orig_noc = (r.get("origen_umbral_noct") or "").strip() or ("SINTETICO_PROVISIONAL" if es_24 else "NO_APLICA")

                conn.execute(
                    text("""
                        UPDATE dim_tienda
                        SET codigo_operativo = :cod,
                            formato = :fmt,
                            es_24_horas = :es24,
                            labora_domingo = :ldom,
                            permite_partido = :ppart,
                            personas_presupuesto = :ppto,
                            venta_min_habil = :vhab,
                            venta_min_dominical = :vdom,
                            venta_min_nocturna = :vnoc,
                            origen_umbral_dyf = CAST(:odyf AS origen_umbral_enum),
                            origen_umbral_noct = CAST(:onoc AS origen_umbral_enum)
                        WHERE id_tienda = :tid
                    """),
                    {
                        "tid": tid,
                        "cod": r["codigo_operativo"].strip() or tid,
                        "fmt": r["formato"].strip() or "TRADICIONAL",
                        "es24": es_24,
                        "ldom": lab_dom,
                        "ppart": perm_part,
                        "ppto": int(float(r["personas_presupuesto"] or 2)),
                        "vhab": v_hab,
                        "vdom": v_dom,
                        "vnoc": v_noc,
                        "odyf": orig_dyf,
                        "onoc": orig_noc,
                    },
                )
                actualizadas += 1
            print(f"2. Parámetros operativos actualizados en dim_tienda: {actualizadas} tiendas.")

        if franjas_csv.exists():
            df_f = pd.read_csv(franjas_csv, dtype=str).fillna("")
            cargadas = 0
            for _, r in df_f.iterrows():
                tid = r["id_tienda"].strip()
                if tid not in tiendas_db:
                    continue
                conn.execute(
                    text("""
                        INSERT INTO dim_tienda_franja_horaria (
                            id_tienda, tipo_servicio, codigo_escenario, tramo,
                            hora_inicio, hora_fin, cruza_medianoche, regla_venta_min, activa
                        ) VALUES (
                            :tid,
                            CAST(:tserv AS tipo_servicio_franja_enum),
                            CAST(:cesc AS codigo_escenario_operativo_enum),
                            :tramo, :hini, :hfin, :cruza,
                            CAST(:regla AS regla_umbral_venta_enum),
                            TRUE
                        )
                        ON CONFLICT (id_tienda, codigo_escenario, tramo) DO UPDATE
                        SET tipo_servicio = EXCLUDED.tipo_servicio,
                            hora_inicio = EXCLUDED.hora_inicio,
                            hora_fin = EXCLUDED.hora_fin,
                            cruza_medianoche = EXCLUDED.cruza_medianoche,
                            regla_venta_min = EXCLUDED.regla_venta_min,
                            activa = TRUE
                    """),
                    {
                        "tid": tid,
                        "tserv": r["tipo_servicio"].strip().upper(),
                        "cesc": r["codigo_escenario"].strip().upper(),
                        "tramo": int(r["tramo"] or 1),
                        "hini": int(r["hora_inicio"]),
                        "hfin": int(r["hora_fin"]),
                        "cruza": a_bool(r["cruza_medianoche"]),
                        "regla": r["regla_venta_min"].strip().upper(),
                    },
                )
                cargadas += 1
            print(f"3. Franjas horarias sincronizadas en dim_tienda_franja_horaria: {cargadas} reglas.")

        resumen_franjas = conn.execute(
            text("""
                SELECT id_tienda, COUNT(*) AS num_escenarios
                FROM dim_tienda_franja_horaria
                GROUP BY id_tienda
                ORDER BY id_tienda
            """)
        ).fetchall()
        print("4. Verificación en BD (escenarios por tienda):", dict(resumen_franjas))

        muestra_cal = conn.execute(
            text("""
                SELECT escenario_nocturno, COUNT(*) AS noches
                FROM vw_calendario_transiciones
                WHERE escenario_nocturno IS NOT NULL
                GROUP BY escenario_nocturno
                ORDER BY noches DESC
            """)
        ).fetchall()
        print("5. Noches clasificadas en vw_calendario_transiciones:", dict(muestra_cal))


if __name__ == "__main__":
    ejecutar()
