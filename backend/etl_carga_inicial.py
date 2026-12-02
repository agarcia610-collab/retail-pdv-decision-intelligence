import os
from pathlib import Path
from datetime import date
import pandas as pd
import numpy as np
from dotenv import load_dotenv
from sqlalchemy import create_engine, text, URL
from psycopg2.extras import execute_values

# Directorios del proyecto
BASE_DIR = Path(__file__).resolve().parent
PROJECT_DIR = BASE_DIR.parent

# Cargar variables desde el .env ubicado en la raíz
ENV_PATH = PROJECT_DIR / ".env"
load_dotenv(ENV_PATH, override=True)

# Validar variables de conexión
required_vars = [
    "DB_HOST",
    "DB_PORT",
    "DB_NAME",
    "DB_USER",
    "DB_PASSWORD",
]

missing_vars = [
    var for var in required_vars
    if not os.getenv(var)
]

if missing_vars:
    raise RuntimeError(
        f"Faltan variables de conexión en .env: {missing_vars}"
    )

DATABASE_URL = URL.create(
    drivername="postgresql+psycopg2",
    username=os.getenv("DB_USER"),
    password=os.getenv("DB_PASSWORD"),
    host=os.getenv("DB_HOST"),
    port=int(os.getenv("DB_PORT")),
    database=os.getenv("DB_NAME"),
)

# Conservar la ubicación original de los datos
DATA_DIR = BASE_DIR / "datos"


def limpiar_decimal_coma(serie: pd.Series, escala: float = 1.0, permitir_nulos: bool = False) -> pd.Series:
    limpia = (
        serie.astype(str)
        .str.strip()
        .str.replace("$", "", regex=False)
        .str.replace("%", "", regex=False)
        .str.replace(" ", "", regex=False)
        .str.replace(",", ".", regex=False)
        .replace({"nan": np.nan, "None": np.nan, "": np.nan})
    )
    valores = pd.to_numeric(limpia, errors="coerce") * escala
    if not permitir_nulos:
        valores = valores.fillna(0.0)
    return valores


def limpiar_miles_punto_a_cop(serie: pd.Series) -> pd.Series:
    limpia = (
        serie.astype(str)
        .str.strip()
        .str.replace("$", "", regex=False)
        .str.replace(" ", "", regex=False)
        .str.replace(".", "", regex=False)
        .str.replace(",", ".", regex=False)
        .replace({"nan": np.nan, "None": np.nan, "": np.nan})
    )
    return (pd.to_numeric(limpia, errors="coerce").fillna(0.0) * 1000.0).round(2)


def mapear_semana_a_mes_contable(anio_semana: str) -> str:
    anio_str, sem_str = str(anio_semana).strip().split("-S")
    sem = int(sem_str)
    if sem == 53 or 1 <= sem <= 4:
        return f"{anio_str}-01"
    if 5 <= sem <= 8:
        return f"{anio_str}-02"
    if 9 <= sem <= 14:
        return f"{anio_str}-03"
    mes_aprox = min(12, max(1, (sem - 1) * 12 // 52 + 1))
    return f"{anio_str}-{mes_aprox:02d}"


def ejecutar_etl():
    archivos_requeridos = [
        "tiendas.csv",
        "transacciones_horarias.csv",
        "costos_laborales_semanal.csv",
        "margen_contribucion.csv",
        "gastos_fijos.csv",
    ]
    faltantes = [f for f in archivos_requeridos if not (DATA_DIR / f).exists()]
    if faltantes:
        raise FileNotFoundError(f"Faltan archivos en {DATA_DIR}: {faltantes}")

    print("1/6 Leyendo los 5 archivos CSV...")
    df_tiendas = pd.read_csv(DATA_DIR / "tiendas.csv", dtype=str)
    df_tx = pd.read_csv(DATA_DIR / "transacciones_horarias.csv", dtype=str)
    df_cl = pd.read_csv(DATA_DIR / "costos_laborales_semanal.csv", dtype=str)
    df_mc = pd.read_csv(DATA_DIR / "margen_contribucion.csv", dtype=str)
    df_gf = pd.read_csv(DATA_DIR / "gastos_fijos.csv", dtype=str)

    for df in (df_tiendas, df_tx, df_cl, df_mc, df_gf):
        df["id_tienda"] = df["id_tienda"].str.strip()

    engine = create_engine(DATABASE_URL)
    raw_conn = engine.raw_connection()

    try:
        with raw_conn.cursor() as cur:
            print("2/6 Poblando dim_calendario (2026)...")
            fechas_2026 = pd.date_range("2026-01-01", "2026-12-31", freq="D")
            iso_cal = fechas_2026.isocalendar()
            festivos_co_2026 = {
                date(2026, 1, 1), date(2026, 1, 12), date(2026, 3, 23),
                date(2026, 4, 2), date(2026, 4, 3), date(2026, 5, 1),
                date(2026, 5, 18), date(2026, 6, 8), date(2026, 6, 15),
                date(2026, 6, 29), date(2026, 7, 20), date(2026, 8, 7),
                date(2026, 8, 17), date(2026, 10, 12), date(2026, 11, 2),
                date(2026, 11, 16), date(2026, 12, 8), date(2026, 12, 25),
            }
            registros_cal = [
                (
                    d.date(),
                    d.strftime("%Y-%m"),
                    f"{int(iso_y)}-S{int(iso_w)}",
                    int(d.isoweekday()),
                    d.date() in festivos_co_2026,
                )
                for d, iso_y, iso_w in zip(fechas_2026, iso_cal["year"], iso_cal["week"])
            ]
            execute_values(
                cur,
                """
                INSERT INTO dim_calendario (fecha, anio_mes, anio_semana_iso, dia_semana, es_festivo_colombia)
                VALUES %s
                ON CONFLICT (fecha) DO UPDATE SET
                    anio_mes = EXCLUDED.anio_mes,
                    anio_semana_iso = EXCLUDED.anio_semana_iso,
                    es_festivo_colombia = EXCLUDED.es_festivo_colombia;
                """,
                registros_cal,
            )

            print("3/6 Poblando zonas, ciudades y las 904 tiendas...")
            zona_placeholder = "ZONA NACIONAL (PENDIENTE MAESTRO)"
            ciudad_placeholder = "POR CLASIFICAR"

            zonas_unicas = sorted(set(df_tiendas["zona"].str.strip()) | {zona_placeholder})
            for z in zonas_unicas:
                cur.execute(
                    "INSERT INTO dim_zona (nombre_zona) VALUES (%s) ON CONFLICT (nombre_zona) DO NOTHING;",
                    (z,),
                )
            cur.execute("SELECT nombre_zona, id_zona FROM dim_zona;")
            mapa_zonas = dict(cur.fetchall())

            pares_ciudad = set(
                zip(df_tiendas["zona"].str.strip(), df_tiendas["ciudad"].str.strip())
            ) | {(zona_placeholder, ciudad_placeholder)}
            for z_nom, c_nom in sorted(pares_ciudad):
                cur.execute(
                    """
                    INSERT INTO dim_ciudad (id_zona, nombre_ciudad)
                    VALUES (%s, %s)
                    ON CONFLICT (id_zona, nombre_ciudad) DO NOTHING;
                    """,
                    (mapa_zonas[z_nom], c_nom),
                )
            cur.execute(
                """
                SELECT z.nombre_zona, c.nombre_ciudad, c.id_ciudad
                FROM dim_ciudad c JOIN dim_zona z ON z.id_zona = c.id_zona;
                """
            )
            mapa_ciudades = {(z, c): cid for z, c, cid in cur.fetchall()}

            meta_piloto = {
                "45":  ("Cartagena 11",  "TRADICIONAL", False, "07:00", "21:00", 8),
                "179": ("Malambo 1",     "TRADICIONAL", False, "07:00", "21:00", 2),
                "551": ("Cucuta 1",      "TRADICIONAL", False, "07:00", "21:00", 7),
                "800": ("Plus 1 Zarzal", "PLUS",        False, "07:00", "21:00", 2),
                "905": ("Plus 13 Cali",  "24H",         True,  "00:00", "23:59", 11),
            }

            registros_tiendas = []
            tiendas_piloto_vistas = set()
            for _, row in df_tiendas.iterrows():
                tid = row["id_tienda"]
                tiendas_piloto_vistas.add(tid)
                cid = mapa_ciudades[(row["zona"].strip(), row["ciudad"].strip())]
                nom, fmt, es24, h_ap, h_ci, ppto = meta_piloto.get(
                    tid, (f"PDV {tid}", "TRADICIONAL", False, "07:00", "21:00", 2)
                )
                registros_tiendas.append((tid, nom, cid, fmt, es24, h_ap, h_ci, ppto))

            todas_ids = (
                set(df_tx["id_tienda"])
                | set(df_cl["id_tienda"])
                | set(df_mc["id_tienda"])
                | set(df_gf["id_tienda"])
            )
            cid_default = mapa_ciudades[(zona_placeholder, ciudad_placeholder)]
            for tid in sorted(todas_ids - tiendas_piloto_vistas):
                registros_tiendas.append(
                    (tid, f"PDV {tid}", cid_default, "TRADICIONAL", False, "07:00", "21:00", 2)
                )

            execute_values(
                cur,
                """
                INSERT INTO dim_tienda (
                    id_tienda, nombre_tienda, id_ciudad, formato,
                    es_24_horas, hora_apertura_base, hora_cierre_base, personas_presupuesto
                ) VALUES %s
                ON CONFLICT (id_tienda) DO UPDATE SET
                    nombre_tienda = EXCLUDED.nombre_tienda,
                    id_ciudad = EXCLUDED.id_ciudad,
                    formato = EXCLUDED.formato,
                    es_24_horas = EXCLUDED.es_24_horas,
                    hora_apertura_base = EXCLUDED.hora_apertura_base,
                    hora_cierre_base = EXCLUDED.hora_cierre_base,
                    personas_presupuesto = EXCLUDED.personas_presupuesto;
                """,
                registros_tiendas,
            )

            categorias_unicas = sorted(df_mc["categoria"].str.strip().unique())
            for cat in categorias_unicas:
                es_estrategico = ("RX" in cat.upper()) or ("OTC" in cat.upper())
                cur.execute(
                    """
                    INSERT INTO dim_categoria_producto (nombre_categoria, es_alto_margen_estrategico)
                    VALUES (%s, %s)
                    ON CONFLICT (nombre_categoria) DO UPDATE SET
                        es_alto_margen_estrategico = EXCLUDED.es_alto_margen_estrategico;
                    """,
                    (cat, es_estrategico),
                )
            cur.execute("SELECT nombre_categoria, id_categoria FROM dim_categoria_producto;")
            mapa_categorias = dict(cur.fetchall())

            print("4/6 Cargando transacciones horarias y nómina semanal depurada...")
            df_tx["hora_int"] = df_tx["hora"].str.slice(0, 2).astype(int)
            df_tx["num_tickets_int"] = pd.to_numeric(df_tx["num_tickets"], errors="coerce").fillna(0).astype(int)
            df_tx["ventas_cop"] = limpiar_decimal_coma(df_tx["ventas_totales"], escala=1.0)

            registros_tx = list(
                df_tx[["id_tienda", "fecha", "hora_int", "num_tickets_int", "ventas_cop"]].itertuples(index=False, name=None)
            )
            execute_values(
                cur,
                """
                INSERT INTO fact_transacciones_horarias (id_tienda, fecha, hora, num_tickets, ventas_netas_cop)
                VALUES %s
                ON CONFLICT (id_tienda, fecha, hora) DO UPDATE SET
                    num_tickets = EXCLUDED.num_tickets,
                    ventas_netas_cop = EXCLUDED.ventas_netas_cop;
                """,
                registros_tx,
                page_size=2000,
            )

            df_cl["colab_prog_int"] = pd.to_numeric(df_cl["colaboradores_programados"], errors="coerce").fillna(0).astype(int)
            df_cl_ded = (
                df_cl.sort_values("colab_prog_int", ascending=False)
                .drop_duplicates(subset=["id_tienda", "anio_semana"], keep="first")
                .copy()
            )
            df_cl_ded["anio_mes_contable"] = df_cl_ded["anio_semana"].apply(mapear_semana_a_mes_contable)
            df_cl_ded["colab_real_int"] = pd.to_numeric(df_cl_ded["colaboradores_reales"], errors="coerce").fillna(0).astype(int)
            for col in [
                "horas_prog_habiles", "horas_reales_habiles", "horas_extras_habiles",
                "horas_domingo_festivo", "horas_extras_dom_fest",
                "costo_ordinario_semana", "costo_recargos_y_extras", "costo_laboral_total",
            ]:
                df_cl_ded[col] = limpiar_decimal_coma(df_cl_ded[col], escala=1.0)

            registros_cl = list(
                df_cl_ded[[
                    "id_tienda", "anio_semana", "anio_mes_contable",
                    "colab_prog_int", "colab_real_int",
                    "horas_prog_habiles", "horas_reales_habiles", "horas_extras_habiles",
                    "horas_domingo_festivo", "horas_extras_dom_fest",
                    "costo_ordinario_semana", "costo_recargos_y_extras", "costo_laboral_total",
                ]].itertuples(index=False, name=None)
            )
            execute_values(
                cur,
                """
                INSERT INTO fact_costos_laborales_semanal (
                    id_tienda, anio_semana, anio_mes_contable,
                    colaboradores_programados, colaboradores_reales,
                    horas_prog_habiles, horas_reales_habiles, horas_extras_habiles,
                    horas_domingo_festivo, horas_extras_dom_fest,
                    costo_ordinario_semana_cop, costo_recargos_y_extras_cop, costo_laboral_total_cop
                ) VALUES %s
                ON CONFLICT (id_tienda, anio_semana) DO UPDATE SET
                    anio_mes_contable = EXCLUDED.anio_mes_contable,
                    colaboradores_programados = EXCLUDED.colaboradores_programados,
                    colaboradores_reales = EXCLUDED.colaboradores_reales,
                    horas_extras_habiles = EXCLUDED.horas_extras_habiles,
                    costo_ordinario_semana_cop = EXCLUDED.costo_ordinario_semana_cop,
                    costo_recargos_y_extras_cop = EXCLUDED.costo_recargos_y_extras_cop,
                    costo_laboral_total_cop = EXCLUDED.costo_laboral_total_cop;
                """,
                registros_cl,
            )

            print("5/6 Cargando margen por categoría y gastos fijos...")
            df_mc["id_categoria"] = df_mc["categoria"].str.strip().map(mapa_categorias)
            df_mc["ventas_cat_cop"] = limpiar_miles_punto_a_cop(df_mc["ventas_categoria"])
            df_mc["mc_pct"] = limpiar_decimal_coma(df_mc["margen_contribucion_pct"], escala=1.0).round(3)

            registros_mc = list(
                df_mc[["id_tienda", "mes_anio", "id_categoria", "ventas_cat_cop", "mc_pct"]].itertuples(index=False, name=None)
            )
            execute_values(
                cur,
                """
                INSERT INTO fact_margen_contribucion_mensual (
                    id_tienda, anio_mes, id_categoria, ventas_categoria_cop, margen_contribucion_pct
                ) VALUES %s
                ON CONFLICT (id_tienda, anio_mes, id_categoria) DO UPDATE SET
                    ventas_categoria_cop = EXCLUDED.ventas_categoria_cop,
                    margen_contribucion_pct = EXCLUDED.margen_contribucion_pct;
                """,
                registros_mc,
                page_size=5000,
            )

            df_gf["arr_cop"] = limpiar_decimal_coma(df_gf["arriendo_servicios"], escala=0.001).round(2)
            df_gf["otr_cop"] = limpiar_decimal_coma(df_gf["otros_gastos_fijos"], escala=0.001).round(2)
            df_gf["meta_cop"] = limpiar_decimal_coma(df_gf["meta_ventas_mes"], escala=1.0, permitir_nulos=True).round(2)
            df_gf["meta_obj"] = df_gf["meta_cop"].astype(object).where(df_gf["meta_cop"].notnull(), None)

            registros_gf = list(
                df_gf[["id_tienda", "mes_anio", "arr_cop", "otr_cop", "meta_obj"]].itertuples(index=False, name=None)
            )
            execute_values(
                cur,
                """
                INSERT INTO fact_gastos_fijos_mensual (
                    id_tienda, anio_mes, arriendo_servicios_cop, otros_gastos_fijos_cop, meta_ventas_mes_cop
                ) VALUES %s
                ON CONFLICT (id_tienda, anio_mes) DO UPDATE SET
                    arriendo_servicios_cop = EXCLUDED.arriendo_servicios_cop,
                    otros_gastos_fijos_cop = EXCLUDED.otros_gastos_fijos_cop,
                    meta_ventas_mes_cop = EXCLUDED.meta_ventas_mes_cop;
                """,
                registros_gf,
                page_size=5000,
            )

            print("6/6 Refrescando vistas materializadas...")
            cur.execute("SELECT refrescar_vistas_estrategicas();")

        raw_conn.commit()
        print("\nETL COMPLETADO CON ÉXITO.")
    except Exception:
        raw_conn.rollback()
        raise
    finally:
        raw_conn.close()

    with engine.connect() as conn:
        resumen = pd.read_sql(
            text("""
                SELECT id_tienda, nombre_tienda, anio_mes, ventas_pos_cop,
                       pct_costo_laboral, margen_ponderado_pct, punto_equilibrio_cop, cuadrante_estrategico
                FROM mv_matriz_estrategica_mensual
                ORDER BY id_tienda, anio_mes;
            """),
            conn,
        )
        print("\nVISTA MATERIALIZADA mv_matriz_estrategica_mensual:")
        print(resumen.to_string(index=False))


if __name__ == "__main__":
    ejecutar_etl()
