BEGIN;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'tipo_servicio_franja_enum') THEN
        CREATE TYPE tipo_servicio_franja_enum AS ENUM ('DIURNO', 'NOCTURNO');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'codigo_escenario_operativo_enum') THEN
        CREATE TYPE codigo_escenario_operativo_enum AS ENUM (
            'DIURNO_HABIL',
            'DIURNO_DYF',
            'NOCT_HABIL_A_HABIL',
            'NOCT_HABIL_A_DOMINGO',
            'NOCT_HABIL_A_FESTIVO',
            'NOCT_DOMINGO_A_HABIL',
            'NOCT_DOMINGO_A_FESTIVO',
            'NOCT_FESTIVO_A_HABIL'
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'regla_umbral_venta_enum') THEN
        CREATE TYPE regla_umbral_venta_enum AS ENUM ('HABIL', 'DOMINICAL', 'NOCTURNA');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'origen_umbral_enum') THEN
        CREATE TYPE origen_umbral_enum AS ENUM (
            'OFICIAL_FINANCIERO',
            'SINTETICO_PROVISIONAL',
            'MOTOR_TECNICO',
            'NO_APLICA'
        );
    END IF;
END $$;

ALTER TABLE dim_tienda
    ADD COLUMN IF NOT EXISTS codigo_operativo VARCHAR(20),
    ADD COLUMN IF NOT EXISTS labora_domingo BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS permite_partido BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS venta_min_habil NUMERIC(14,2) NOT NULL DEFAULT 420000.00,
    ADD COLUMN IF NOT EXISTS venta_min_dominical NUMERIC(14,2) NOT NULL DEFAULT 420000.00,
    ADD COLUMN IF NOT EXISTS venta_min_nocturna NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    ADD COLUMN IF NOT EXISTS origen_umbral_habil origen_umbral_enum NOT NULL DEFAULT 'OFICIAL_FINANCIERO',
    ADD COLUMN IF NOT EXISTS origen_umbral_dyf origen_umbral_enum NOT NULL DEFAULT 'SINTETICO_PROVISIONAL',
    ADD COLUMN IF NOT EXISTS origen_umbral_noct origen_umbral_enum NOT NULL DEFAULT 'NO_APLICA';

UPDATE dim_tienda
SET codigo_operativo = COALESCE(codigo_operativo, id_tienda),
    es_24_horas = CASE WHEN id_tienda = '905' OR formato = '24H' THEN TRUE ELSE es_24_horas END;

UPDATE dim_tienda
SET venta_min_dominical = CASE WHEN labora_domingo THEN venta_min_habil * 1.00 ELSE 0.00 END,
    venta_min_nocturna  = CASE WHEN es_24_horas THEN venta_min_habil * 1.00 ELSE 0.00 END,
    origen_umbral_dyf   = CASE WHEN labora_domingo THEN 'SINTETICO_PROVISIONAL'::origen_umbral_enum ELSE 'NO_APLICA'::origen_umbral_enum END,
    origen_umbral_noct  = CASE WHEN es_24_horas THEN 'SINTETICO_PROVISIONAL'::origen_umbral_enum ELSE 'NO_APLICA'::origen_umbral_enum END;

CREATE UNIQUE INDEX IF NOT EXISTS uq_dim_tienda_codigo_operativo
    ON dim_tienda(codigo_operativo)
    WHERE codigo_operativo IS NOT NULL;

CREATE TABLE IF NOT EXISTS dim_tienda_franja_horaria (
    id_franja SERIAL PRIMARY KEY,
    id_tienda VARCHAR(15) NOT NULL REFERENCES dim_tienda(id_tienda) ON DELETE CASCADE,
    tipo_servicio tipo_servicio_franja_enum NOT NULL,
    codigo_escenario codigo_escenario_operativo_enum NOT NULL,
    tramo SMALLINT NOT NULL DEFAULT 1,
    hora_inicio SMALLINT NOT NULL,
    hora_fin SMALLINT NOT NULL,
    cruza_medianoche BOOLEAN NOT NULL DEFAULT FALSE,
    regla_venta_min regla_umbral_venta_enum NOT NULL DEFAULT 'HABIL',
    umbral_venta_cop_override NUMERIC(14,2),
    activa BOOLEAN NOT NULL DEFAULT TRUE,

    CONSTRAINT uq_tienda_escenario_tramo UNIQUE (id_tienda, codigo_escenario, tramo),
    CONSTRAINT ck_franja_tramo_valido CHECK (tramo IN (1, 2)),
    CONSTRAINT ck_franja_hora_inicio CHECK (hora_inicio BETWEEN 0 AND 23),
    CONSTRAINT ck_franja_hora_fin CHECK (hora_fin BETWEEN 0 AND 24),
    CONSTRAINT ck_franja_coherencia_medianoche CHECK (
        (cruza_medianoche = FALSE AND hora_fin > hora_inicio)
        OR (cruza_medianoche = TRUE AND tipo_servicio = 'NOCTURNO' AND hora_fin <= hora_inicio AND hora_fin < 24)
    ),
    CONSTRAINT ck_franja_coherencia_servicio CHECK (
        (tipo_servicio = 'DIURNO' AND codigo_escenario IN ('DIURNO_HABIL', 'DIURNO_DYF'))
        OR (tipo_servicio = 'NOCTURNO' AND codigo_escenario NOT IN ('DIURNO_HABIL', 'DIURNO_DYF'))
    )
);

CREATE INDEX IF NOT EXISTS ix_franja_tienda_escenario
    ON dim_tienda_franja_horaria(id_tienda, codigo_escenario)
    WHERE activa = TRUE;

CREATE TABLE IF NOT EXISTS fact_dotacion_real_horaria (
    id_tienda VARCHAR(15) NOT NULL REFERENCES dim_tienda(id_tienda) ON DELETE CASCADE,
    fecha DATE NOT NULL REFERENCES dim_calendario(fecha),
    hora SMALLINT NOT NULL,
    personas_reales SMALLINT NOT NULL DEFAULT 0,
    PRIMARY KEY (id_tienda, fecha, hora),
    CONSTRAINT ck_dot_real_hora_valida CHECK (hora BETWEEN 0 AND 23),
    CONSTRAINT ck_dot_real_no_negativa CHECK (personas_reales >= 0)
);

CREATE INDEX IF NOT EXISTS ix_dot_real_fecha ON fact_dotacion_real_horaria(fecha);

CREATE OR REPLACE VIEW vw_calendario_transiciones AS
WITH base_cal AS (
    SELECT
        c.fecha,
        c.anio_mes,
        c.anio_semana_iso,
        c.dia_semana,
        c.es_festivo_colombia,
        CASE
            WHEN c.dia_semana = 7 THEN 'DOMINGO'
            WHEN c.es_festivo_colombia = TRUE THEN 'FESTIVO'
            ELSE 'HABIL'
        END AS tipo_dia
    FROM dim_calendario c
),
con_siguiente AS (
    SELECT
        b.*,
        LEAD(b.fecha) OVER (ORDER BY b.fecha) AS fecha_siguiente,
        LEAD(b.tipo_dia) OVER (ORDER BY b.fecha) AS tipo_dia_siguiente
    FROM base_cal b
)
SELECT
    fecha,
    anio_mes,
    anio_semana_iso,
    dia_semana,
    es_festivo_colombia,
    tipo_dia,
    fecha_siguiente,
    tipo_dia_siguiente,
    CASE
        WHEN tipo_dia = 'HABIL' THEN 'DIURNO_HABIL'::codigo_escenario_operativo_enum
        ELSE 'DIURNO_DYF'::codigo_escenario_operativo_enum
    END AS escenario_diurno,
    CASE
        WHEN tipo_dia = 'HABIL'   AND tipo_dia_siguiente = 'HABIL'   THEN 'NOCT_HABIL_A_HABIL'::codigo_escenario_operativo_enum
        WHEN tipo_dia = 'HABIL'   AND tipo_dia_siguiente = 'DOMINGO' THEN 'NOCT_HABIL_A_DOMINGO'::codigo_escenario_operativo_enum
        WHEN tipo_dia = 'HABIL'   AND tipo_dia_siguiente = 'FESTIVO' THEN 'NOCT_HABIL_A_FESTIVO'::codigo_escenario_operativo_enum
        WHEN tipo_dia = 'DOMINGO' AND tipo_dia_siguiente = 'HABIL'   THEN 'NOCT_DOMINGO_A_HABIL'::codigo_escenario_operativo_enum
        WHEN tipo_dia = 'DOMINGO' AND tipo_dia_siguiente = 'FESTIVO' THEN 'NOCT_DOMINGO_A_FESTIVO'::codigo_escenario_operativo_enum
        WHEN tipo_dia = 'FESTIVO' AND tipo_dia_siguiente = 'HABIL'   THEN 'NOCT_FESTIVO_A_HABIL'::codigo_escenario_operativo_enum
        WHEN tipo_dia = 'FESTIVO' AND tipo_dia_siguiente IN ('DOMINGO', 'FESTIVO') THEN 'NOCT_DOMINGO_A_FESTIVO'::codigo_escenario_operativo_enum
        ELSE NULL
    END AS escenario_nocturno
FROM con_siguiente;

COMMIT;

-- Permisos operativos para el usuario de aplicación (Principio de mínimo privilegio)
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_backend_user') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON dim_tienda TO app_backend_user;
        GRANT SELECT, INSERT, UPDATE, DELETE ON dim_tienda_franja_horaria TO app_backend_user;
        GRANT USAGE, SELECT ON SEQUENCE dim_tienda_franja_horaria_id_franja_seq TO app_backend_user;
        GRANT SELECT, INSERT, UPDATE, DELETE ON fact_dotacion_real_horaria TO app_backend_user;
        GRANT SELECT ON vw_calendario_transiciones TO app_backend_user;
    END IF;
END $$;
