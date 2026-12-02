-- ============================================================================
-- PROYECTO: RETAIL PDV DECISION INTELLIGENCE
-- ESQUEMA UNIFICADO POSTGRESQL (OLTP + HUMAN-IN-THE-LOOP + CAPA SEMÁNTICA IA)
-- ============================================================================

BEGIN;

-- 0. EXTENSIONES PARA BÚSQUEDA DIFUSA Y AGENTE EN LENGUAJE NATURAL
CREATE EXTENSION IF NOT EXISTS pg_trgm;

DO $$
BEGIN
    CREATE EXTENSION IF NOT EXISTS vector;
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'Extensión pgvector aún no instalada en el sistema operativo; se omitió sin detener la creación de tablas.';
END $$;

-- ============================================================================
-- 1. TIPOS ENUMERADOS DE DOMINIO
-- ============================================================================
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'tipo_escenario_enum') THEN
        CREATE TYPE tipo_escenario_enum AS ENUM (
            'SUGERIDO_IA',
            'PROPUESTA_ADMIN',
            'AJUSTE_DIRECTOR'
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'estado_ciclo_enum') THEN
        CREATE TYPE estado_ciclo_enum AS ENUM (
            'SUGERIDO_GENERADO',
            'EN_REVISION_ADMIN',
            'CONTRAPROPUESTA_ADMIN',
            'EN_REVISION_DIRECTOR',
            'APROBADO_CONGELADO'
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'estado_turno_oficial_enum') THEN
        CREATE TYPE estado_turno_oficial_enum AS ENUM (
            'PUBLICADO_ORIGINAL',
            'CUBIERTO_POR_REEMPLAZO',
            'AUSENCIA_SIN_COBERTURA',
            'MODIFICADO_OPERACION'
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'tipo_novedad_enum') THEN
        CREATE TYPE tipo_novedad_enum AS ENUM (
            'AUSENCIA_INCAPACIDAD',
            'AUSENCIA_PERMISO',
            'AUSENCIA_INJUSTIFICADA',
            'REEMPLAZO_COBERTURA',
            'APOYO_DEMANDA_PICO',
            'APOYO_INVENTARIO',
            'EXTENSION_TURNO'
        );
    END IF;
END $$;

-- ============================================================================
-- 2. BLOQUE A: DIMENSIONES GEOGRÁFICAS, COMERCIALES Y CALENDARIO
-- ============================================================================
CREATE TABLE IF NOT EXISTS dim_zona (
    id_zona SERIAL PRIMARY KEY,
    nombre_zona VARCHAR(60) UNIQUE NOT NULL
);

CREATE TABLE IF NOT EXISTS dim_ciudad (
    id_ciudad SERIAL PRIMARY KEY,
    id_zona INT NOT NULL REFERENCES dim_zona(id_zona),
    nombre_ciudad VARCHAR(60) NOT NULL,
    CONSTRAINT uq_ciudad_zona_nombre UNIQUE (id_zona, nombre_ciudad)
);

CREATE TABLE IF NOT EXISTS dim_tienda (
    id_tienda VARCHAR(15) PRIMARY KEY,
    nombre_tienda VARCHAR(100) NOT NULL,
    id_ciudad INT NOT NULL REFERENCES dim_ciudad(id_ciudad),
    formato VARCHAR(30) NOT NULL DEFAULT 'TRADICIONAL',
    es_24_horas BOOLEAN NOT NULL DEFAULT FALSE,
    hora_apertura_base TIME NOT NULL DEFAULT '07:00',
    hora_cierre_base TIME NOT NULL DEFAULT '21:00',
    personas_presupuesto INT NOT NULL DEFAULT 2,
    capacidad_tickets_hora INT NOT NULL DEFAULT 12,
    dotacion_minima_seguridad INT NOT NULL DEFAULT 1,
    meta_costo_laboral_pct NUMERIC(5,2) NOT NULL DEFAULT 12.00,
    umbral_margen_saludable_pct NUMERIC(5,2) NOT NULL DEFAULT 22.00,
    activa BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE INDEX IF NOT EXISTS ix_dim_tienda_nombre_trgm
    ON dim_tienda USING gin (nombre_tienda gin_trgm_ops);

CREATE TABLE IF NOT EXISTS dim_categoria_producto (
    id_categoria SERIAL PRIMARY KEY,
    nombre_categoria VARCHAR(80) UNIQUE NOT NULL,
    es_alto_margen_estrategico BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS dim_calendario (
    fecha DATE PRIMARY KEY,
    anio_mes CHAR(7) NOT NULL,
    anio_semana_iso VARCHAR(8) NOT NULL,
    dia_semana SMALLINT NOT NULL CHECK (dia_semana BETWEEN 1 AND 7),
    es_festivo_colombia BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS ix_calendario_mes ON dim_calendario(anio_mes);
CREATE INDEX IF NOT EXISTS ix_calendario_semana ON dim_calendario(anio_semana_iso);

-- ============================================================================
-- 3. BLOQUE B: PERSONAS, ROLES Y NIVEL DE INTERACCIÓN (RBAC)
-- ============================================================================
CREATE TABLE IF NOT EXISTS rol_sistema (
    codigo_rol VARCHAR(30) PRIMARY KEY,
    nivel_jerarquico SMALLINT NOT NULL,
    puede_proponer_turnos BOOLEAN NOT NULL DEFAULT FALSE,
    puede_aprobar_turnos BOOLEAN NOT NULL DEFAULT FALSE,
    puede_registrar_novedades BOOLEAN NOT NULL DEFAULT FALSE,
    puede_ver_margen_financiero BOOLEAN NOT NULL DEFAULT FALSE,
    puede_usar_agente_ia BOOLEAN NOT NULL DEFAULT TRUE
);

INSERT INTO rol_sistema (
    codigo_rol, nivel_jerarquico, puede_proponer_turnos, puede_aprobar_turnos,
    puede_registrar_novedades, puede_ver_margen_financiero, puede_usar_agente_ia
) VALUES
    ('AUXILIAR_PDV',    1, FALSE, FALSE, FALSE, FALSE, TRUE),
    ('ADMIN_PDV',       2, TRUE,  FALSE, TRUE,  FALSE, TRUE),
    ('DIRECTOR_ZONA',   3, TRUE,  TRUE,  TRUE,  TRUE,  TRUE),
    ('CONTROL_PLANTA',  4, TRUE,  TRUE,  TRUE,  TRUE,  TRUE)
ON CONFLICT (codigo_rol) DO NOTHING;

CREATE TABLE IF NOT EXISTS usuario_sistema (
    id_usuario SERIAL PRIMARY KEY,
    documento_identidad VARCHAR(20) UNIQUE NOT NULL,
    nombre_completo VARCHAR(120) NOT NULL,
    correo_corporativo VARCHAR(120) UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    codigo_rol VARCHAR(30) NOT NULL REFERENCES rol_sistema(codigo_rol),
    activo BOOLEAN NOT NULL DEFAULT TRUE,
    creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS usuario_alcance_jerarquico (
    id_alcance SERIAL PRIMARY KEY,
    id_usuario INT NOT NULL REFERENCES usuario_sistema(id_usuario) ON DELETE CASCADE,
    tipo_alcance VARCHAR(15) NOT NULL,
    id_zona INT REFERENCES dim_zona(id_zona),
    id_ciudad INT REFERENCES dim_ciudad(id_ciudad),
    id_tienda VARCHAR(15) REFERENCES dim_tienda(id_tienda),
    CONSTRAINT ck_tipo_alcance CHECK (tipo_alcance IN ('GLOBAL', 'ZONA', 'CIUDAD', 'TIENDA'))
);

CREATE INDEX IF NOT EXISTS ix_alcance_usuario ON usuario_alcance_jerarquico(id_usuario);

CREATE TABLE IF NOT EXISTS colaborador_planta (
    id_colaborador SERIAL PRIMARY KEY,
    documento_identidad VARCHAR(20) UNIQUE NOT NULL,
    nombre_completo VARCHAR(120) NOT NULL,
    id_tienda_base VARCHAR(15) NOT NULL REFERENCES dim_tienda(id_tienda),
    id_usuario INT UNIQUE REFERENCES usuario_sistema(id_usuario),
    cargo VARCHAR(40) NOT NULL,
    salario_basico_mensual_cop NUMERIC(12,2) NOT NULL,
    costo_hora_ordinaria_cop NUMERIC(10,2) NOT NULL,
    jornada_max_semanal_horas NUMERIC(4,1) NOT NULL DEFAULT 42.0,
    activo BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE INDEX IF NOT EXISTS ix_colaborador_tienda_base ON colaborador_planta(id_tienda_base);

-- ============================================================================
-- 4. BLOQUE C: TABLAS DE HECHOS (LOS 5 ARCHIVOS CSV NORMALIZADOS)
-- ============================================================================
CREATE TABLE IF NOT EXISTS fact_transacciones_horarias (
    id_tienda VARCHAR(15) NOT NULL REFERENCES dim_tienda(id_tienda),
    fecha DATE NOT NULL REFERENCES dim_calendario(fecha),
    hora SMALLINT NOT NULL,
    num_tickets INT NOT NULL,
    ventas_netas_cop NUMERIC(14,2) NOT NULL,
    PRIMARY KEY (id_tienda, fecha, hora),
    CONSTRAINT ck_tx_hora_valida CHECK (hora BETWEEN 0 AND 23),
    CONSTRAINT ck_tx_tickets_no_negativos CHECK (num_tickets >= 0)
);

CREATE TABLE IF NOT EXISTS fact_costos_laborales_semanal (
    id_tienda VARCHAR(15) NOT NULL REFERENCES dim_tienda(id_tienda),
    anio_semana VARCHAR(8) NOT NULL,
    anio_mes_contable CHAR(7) NOT NULL,
    colaboradores_programados SMALLINT NOT NULL,
    colaboradores_reales SMALLINT NOT NULL,
    horas_prog_habiles NUMERIC(6,2) NOT NULL,
    horas_reales_habiles NUMERIC(6,2) NOT NULL,
    horas_extras_habiles NUMERIC(6,2) NOT NULL DEFAULT 0,
    horas_domingo_festivo NUMERIC(6,2) NOT NULL DEFAULT 0,
    horas_extras_dom_fest NUMERIC(6,2) NOT NULL DEFAULT 0,
    costo_ordinario_semana_cop NUMERIC(14,2) NOT NULL,
    costo_recargos_y_extras_cop NUMERIC(14,2) NOT NULL,
    costo_laboral_total_cop NUMERIC(14,2) NOT NULL,
    PRIMARY KEY (id_tienda, anio_semana)
);

CREATE INDEX IF NOT EXISTS ix_costos_sem_tienda_mes
    ON fact_costos_laborales_semanal(id_tienda, anio_mes_contable);

CREATE TABLE IF NOT EXISTS fact_margen_contribucion_mensual (
    id_tienda VARCHAR(15) NOT NULL REFERENCES dim_tienda(id_tienda),
    anio_mes CHAR(7) NOT NULL,
    id_categoria INT NOT NULL REFERENCES dim_categoria_producto(id_categoria),
    ventas_categoria_cop NUMERIC(14,2) NOT NULL,
    margen_contribucion_pct NUMERIC(6,3) NOT NULL,
    margen_contribucion_cop NUMERIC(14,2) GENERATED ALWAYS AS (
        ROUND(ventas_categoria_cop * (margen_contribucion_pct / 100.0), 2)
    ) STORED,
    PRIMARY KEY (id_tienda, anio_mes, id_categoria)
);

CREATE TABLE IF NOT EXISTS fact_gastos_fijos_mensual (
    id_tienda VARCHAR(15) NOT NULL REFERENCES dim_tienda(id_tienda),
    anio_mes CHAR(7) NOT NULL,
    arriendo_servicios_cop NUMERIC(14,2) NOT NULL,
    otros_gastos_fijos_cop NUMERIC(14,2) NOT NULL,
    gastos_fijos_totales_cop NUMERIC(14,2) GENERATED ALWAYS AS (
        arriendo_servicios_cop + otros_gastos_fijos_cop
    ) STORED,
    meta_ventas_mes_cop NUMERIC(14,2),
    PRIMARY KEY (id_tienda, anio_mes)
);

-- ============================================================================
-- 5. BLOQUE D: NEGOCIACIÓN PRE-MES (3 ESCENARIOS), TURNO OFICIAL Y NOVEDADES
-- ============================================================================
CREATE TABLE IF NOT EXISTS ciclo_programacion_mes (
    id_ciclo SERIAL PRIMARY KEY,
    id_tienda VARCHAR(15) NOT NULL REFERENCES dim_tienda(id_tienda),
    anio_mes CHAR(7) NOT NULL,
    estado estado_ciclo_enum NOT NULL DEFAULT 'SUGERIDO_GENERADO',
    id_escenario_aprobado INT,
    aprobado_por_usuario_id INT REFERENCES usuario_sistema(id_usuario),
    fecha_aprobacion TIMESTAMPTZ,
    creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_ciclo_tienda_mes UNIQUE (id_tienda, anio_mes)
);

CREATE INDEX IF NOT EXISTS ix_ciclo_tienda ON ciclo_programacion_mes(id_tienda);
CREATE INDEX IF NOT EXISTS ix_ciclo_anio_mes ON ciclo_programacion_mes(anio_mes);

CREATE TABLE IF NOT EXISTS escenario_programacion (
    id_escenario SERIAL PRIMARY KEY,
    id_ciclo INT NOT NULL REFERENCES ciclo_programacion_mes(id_ciclo) ON DELETE CASCADE,
    tipo_escenario tipo_escenario_enum NOT NULL,
    version INT NOT NULL DEFAULT 1,
    es_version_activa BOOLEAN NOT NULL DEFAULT TRUE,

    creado_por_usuario_id INT NOT NULL REFERENCES usuario_sistema(id_usuario),
    rol_autor VARCHAR(30) NOT NULL REFERENCES rol_sistema(codigo_rol),
    comentario_sustento TEXT,

    planta_requerida_personas INT NOT NULL,
    horas_ordinarias_tot NUMERIC(8,2) NOT NULL DEFAULT 0,
    horas_extras_habiles_tot NUMERIC(8,2) NOT NULL DEFAULT 0,
    horas_recargo_nocturno_tot NUMERIC(8,2) NOT NULL DEFAULT 0,
    horas_dom_fest_tot NUMERIC(8,2) NOT NULL DEFAULT 0,

    costo_ordinario_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    costo_recargos_extras_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    costo_laboral_total_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    pct_costo_sobre_venta_est NUMERIC(5,2) NOT NULL DEFAULT 0,
    cumple_equilibrio_financiero BOOLEAN NOT NULL DEFAULT TRUE,

    creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS ix_escenario_ciclo_tipo
    ON escenario_programacion(id_ciclo, tipo_escenario, es_version_activa);

-- Enlace diferido de la llave foránea circular una vez creada escenario_programacion
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'fk_ciclo_escenario_aprobado'
    ) THEN
        ALTER TABLE ciclo_programacion_mes
            ADD CONSTRAINT fk_ciclo_escenario_aprobado
            FOREIGN KEY (id_escenario_aprobado)
            REFERENCES escenario_programacion(id_escenario);
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS escenario_turno_detalle (
    id_detalle BIGSERIAL PRIMARY KEY,
    id_escenario INT NOT NULL REFERENCES escenario_programacion(id_escenario) ON DELETE CASCADE,
    id_colaborador INT REFERENCES colaborador_planta(id_colaborador),
    cargo_requerido VARCHAR(40) NOT NULL,
    fecha DATE NOT NULL REFERENCES dim_calendario(fecha),
    hora_inicio TIME NOT NULL,
    hora_fin TIME NOT NULL,
    minutos_descanso INT NOT NULL DEFAULT 60,

    horas_netas NUMERIC(5,2) NOT NULL,
    horas_extra_habil NUMERIC(5,2) NOT NULL DEFAULT 0,
    horas_recargo_nocturno NUMERIC(5,2) NOT NULL DEFAULT 0,
    horas_dom_fest NUMERIC(5,2) NOT NULL DEFAULT 0,
    costo_turno_cop NUMERIC(12,2) NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_escenario_detalle_esc ON escenario_turno_detalle(id_escenario);
CREATE INDEX IF NOT EXISTS ix_escenario_detalle_fecha ON escenario_turno_detalle(fecha);

CREATE TABLE IF NOT EXISTS turno_oficial_mes (
    id_turno_oficial BIGSERIAL PRIMARY KEY,
    id_ciclo INT NOT NULL REFERENCES ciclo_programacion_mes(id_ciclo),
    id_escenario_origen INT NOT NULL REFERENCES escenario_programacion(id_escenario),
    id_tienda VARCHAR(15) NOT NULL REFERENCES dim_tienda(id_tienda),
    anio_mes CHAR(7) NOT NULL,
    id_colaborador_titular INT NOT NULL REFERENCES colaborador_planta(id_colaborador),
    cargo VARCHAR(40) NOT NULL,

    fecha DATE NOT NULL REFERENCES dim_calendario(fecha),
    hora_inicio_aprobada TIME NOT NULL,
    hora_fin_aprobada TIME NOT NULL,
    minutos_descanso INT NOT NULL DEFAULT 60,
    costo_aprobado_cop NUMERIC(12,2) NOT NULL,

    estado_operativo estado_turno_oficial_enum NOT NULL DEFAULT 'PUBLICADO_ORIGINAL',
    publicado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS ix_turno_oficial_tienda_fecha
    ON turno_oficial_mes(id_tienda, fecha);
CREATE INDEX IF NOT EXISTS ix_turno_oficial_colaborador_mes
    ON turno_oficial_mes(id_colaborador_titular, anio_mes);

CREATE TABLE IF NOT EXISTS novedad_operativa_mes (
    id_novedad BIGSERIAL PRIMARY KEY,
    id_tienda_destino VARCHAR(15) NOT NULL REFERENCES dim_tienda(id_tienda),
    id_turno_oficial_afectado BIGINT REFERENCES turno_oficial_mes(id_turno_oficial),
    tipo_novedad tipo_novedad_enum NOT NULL,

    id_colaborador_ausente INT REFERENCES colaborador_planta(id_colaborador),
    id_colaborador_reemplazo_o_apoyo INT REFERENCES colaborador_planta(id_colaborador),
    id_tienda_origen_apoyo VARCHAR(15) REFERENCES dim_tienda(id_tienda),

    fecha_novedad DATE NOT NULL REFERENCES dim_calendario(fecha),
    hora_inicio_real TIME,
    hora_fin_real TIME,

    horas_extras_generadas NUMERIC(5,2) NOT NULL DEFAULT 0,
    horas_recargo_nocturno_gen NUMERIC(5,2) NOT NULL DEFAULT 0,
    sobrecosto_neto_cop NUMERIC(12,2) NOT NULL DEFAULT 0,

    observacion TEXT NOT NULL,
    registrado_por_usuario_id INT NOT NULL REFERENCES usuario_sistema(id_usuario),
    aprobado_por_usuario_id INT REFERENCES usuario_sistema(id_usuario),
    creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS ix_novedad_tienda_fecha
    ON novedad_operativa_mes(id_tienda_destino, fecha_novedad);

-- ============================================================================
-- 6. BLOQUE E: TABLA FORENSE INMUTABLE DE LOG (PARTICIONADA + PURGA A 5 AÑOS)
-- ============================================================================
CREATE TABLE IF NOT EXISTS auditoria_turnos_log (
    id_log BIGSERIAL,
    fecha_evento TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    id_tienda VARCHAR(15) NOT NULL REFERENCES dim_tienda(id_tienda),
    anio_mes CHAR(7) NOT NULL,
    entidad_afectada VARCHAR(40) NOT NULL,
    id_registro_afectado BIGINT NOT NULL,
    accion VARCHAR(40) NOT NULL,

    id_usuario INT NOT NULL REFERENCES usuario_sistema(id_usuario),
    rol_usuario VARCHAR(30) NOT NULL,
    ip_origen VARCHAR(45),

    valores_anteriores JSONB,
    valores_nuevos JSONB,
    delta_costo_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    motivo TEXT,

    PRIMARY KEY (id_log, fecha_evento)
) PARTITION BY RANGE (fecha_evento);

CREATE INDEX IF NOT EXISTS ix_audit_tienda_periodo ON auditoria_turnos_log(id_tienda, anio_mes);
CREATE INDEX IF NOT EXISTS ix_audit_usuario_fecha ON auditoria_turnos_log(id_usuario, fecha_evento);

CREATE TABLE IF NOT EXISTS auditoria_turnos_log_y2026 PARTITION OF auditoria_turnos_log
    FOR VALUES FROM ('2026-01-01 00:00:00-05') TO ('2027-01-01 00:00:00-05');

CREATE TABLE IF NOT EXISTS auditoria_turnos_log_y2027 PARTITION OF auditoria_turnos_log
    FOR VALUES FROM ('2027-01-01 00:00:00-05') TO ('2028-01-01 00:00:00-05');

CREATE TABLE IF NOT EXISTS auditoria_turnos_log_default PARTITION OF auditoria_turnos_log
    DEFAULT;

-- Función para crear particiones anuales futuras automáticamente
CREATE OR REPLACE FUNCTION crear_particion_anual_log_turnos(anio_objetivo INT)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    nombre_particion TEXT := FORMAT('auditoria_turnos_log_y%s', anio_objetivo);
    fecha_inicio TEXT := FORMAT('%s-01-01 00:00:00-05', anio_objetivo);
    fecha_fin TEXT := FORMAT('%s-01-01 00:00:00-05', anio_objetivo + 1);
BEGIN
    EXECUTE FORMAT(
        'CREATE TABLE IF NOT EXISTS %I PARTITION OF auditoria_turnos_log FOR VALUES FROM (%L) TO (%L);',
        nombre_particion, fecha_inicio, fecha_fin
    );
END;
$$;

-- Función de depuración automática para particiones con más de 5 años de antigüedad
CREATE OR REPLACE FUNCTION purgar_logs_turnos_mayores_5_anios()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
    particion RECORD;
    anio_corte INT := EXTRACT(YEAR FROM CURRENT_DATE) - 5;
    anio_particion INT;
BEGIN
    FOR particion IN
        SELECT inhrelid::regclass::text AS nombre_tabla
        FROM pg_inherits
        WHERE inhparent = 'auditoria_turnos_log'::regclass
    LOOP
        anio_particion := SUBSTRING(particion.nombre_tabla FROM 'y([0-9]{4})$')::INT;
        IF anio_particion IS NOT NULL AND anio_particion < anio_corte THEN
            EXECUTE FORMAT('DROP TABLE IF EXISTS %I;', particion.nombre_tabla);
            RAISE NOTICE 'Partición depurada (>5 años): %', particion.nombre_tabla;
        END IF;
    END LOOP;
END;
$$;

-- Blindaje de inmutabilidad si existe el rol de aplicación
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_backend_user') THEN
        REVOKE UPDATE, DELETE, TRUNCATE ON auditoria_turnos_log FROM app_backend_user;
        GRANT SELECT, INSERT ON auditoria_turnos_log TO app_backend_user;
    END IF;
END $$;

-- ============================================================================
-- 7. BLOQUE F: VISTAS MATERIALIZADAS Y DICCIONARIO SEMÁNTICO (AGENTE IA)
-- ============================================================================
CREATE MATERIALIZED VIEW IF NOT EXISTS mv_matriz_estrategica_mensual AS
WITH ventas_mes AS (
    SELECT t.id_tienda, c.anio_mes,
           SUM(t.num_tickets) AS tickets_mes,
           SUM(t.ventas_netas_cop) AS ventas_pos_cop
    FROM fact_transacciones_horarias t
    JOIN dim_calendario c ON c.fecha = t.fecha
    GROUP BY t.id_tienda, c.anio_mes
),
nomina_mes AS (
    SELECT id_tienda, anio_mes_contable AS anio_mes,
           SUM(costo_ordinario_semana_cop) AS costo_ordinario_cop,
           SUM(costo_recargos_y_extras_cop) AS costo_recargos_cop,
           SUM(costo_laboral_total_cop) AS costo_laboral_cop
    FROM fact_costos_laborales_semanal
    GROUP BY id_tienda, anio_mes_contable
),
margen_mes AS (
    SELECT id_tienda, anio_mes,
           SUM(ventas_categoria_cop) AS ventas_cat_cop,
           SUM(margen_contribucion_cop) AS contribucion_cop,
           ROUND((SUM(margen_contribucion_cop) / NULLIF(SUM(ventas_categoria_cop), 0)) * 100.0, 2) AS margen_ponderado_pct
    FROM fact_margen_contribucion_mensual
    GROUP BY id_tienda, anio_mes
)
SELECT
    d.id_tienda, d.nombre_tienda, ci.nombre_ciudad, z.nombre_zona, d.formato,
    v.anio_mes, v.tickets_mes, v.ventas_pos_cop,
    n.costo_ordinario_cop, n.costo_recargos_cop, n.costo_laboral_cop,
    ROUND((n.costo_laboral_cop / NULLIF(v.ventas_pos_cop, 0)) * 100.0, 2) AS pct_costo_laboral,
    ROUND(n.costo_recargos_cop * 0.25, 2) AS potencial_ahorro_25pct_recargos_cop,
    m.margen_ponderado_pct,
    g.gastos_fijos_totales_cop,
    ROUND((n.costo_laboral_cop + g.gastos_fijos_totales_cop) / NULLIF(m.margen_ponderado_pct / 100.0, 0), 2) AS punto_equilibrio_cop,
    CASE
        WHEN (n.costo_laboral_cop / NULLIF(v.ventas_pos_cop, 0)) * 100.0 > d.meta_costo_laboral_pct
             AND m.margen_ponderado_pct < d.umbral_margen_saludable_pct THEN 'ZONA_CRITICA_DOBLE'
        WHEN m.margen_ponderado_pct < d.umbral_margen_saludable_pct
             OR v.ventas_pos_cop < ((n.costo_laboral_cop + g.gastos_fijos_totales_cop) / NULLIF(m.margen_ponderado_pct / 100.0, 0)) THEN 'RIESGO_COMERCIAL_MARGEN'
        WHEN (n.costo_laboral_cop / NULLIF(v.ventas_pos_cop, 0)) * 100.0 > d.meta_costo_laboral_pct THEN 'OPTIMIZAR_MALLA_LABORAL'
        ELSE 'ESTRELLA_EFICIENTE'
    END AS cuadrante_estrategico
FROM ventas_mes v
JOIN dim_tienda d ON d.id_tienda = v.id_tienda
JOIN dim_ciudad ci ON ci.id_ciudad = d.id_ciudad
JOIN dim_zona z ON z.id_zona = ci.id_zona
LEFT JOIN nomina_mes n ON n.id_tienda = v.id_tienda AND n.anio_mes = v.anio_mes
LEFT JOIN margen_mes m ON m.id_tienda = v.id_tienda AND n.anio_mes = m.anio_mes
LEFT JOIN fact_gastos_fijos_mensual g ON g.id_tienda = v.id_tienda AND g.anio_mes = v.anio_mes;

CREATE UNIQUE INDEX IF NOT EXISTS uq_mv_matriz_tienda_mes
    ON mv_matriz_estrategica_mensual(id_tienda, anio_mes);

-- Segunda Vista Materializada: Comparativo de los 3 Escenarios + Desviación Intra-Mes
CREATE MATERIALIZED VIEW IF NOT EXISTS mv_comparativo_escenarios_mes AS
WITH novedades_mes AS (
    SELECT n.id_tienda_destino AS id_tienda, cal.anio_mes,
           COUNT(*) AS total_novedades_mes,
           SUM(n.horas_extras_generadas) AS horas_extras_novedades,
           SUM(n.sobrecosto_neto_cop) AS sobrecosto_novedades_cop
    FROM novedad_operativa_mes n
    JOIN dim_calendario cal ON cal.fecha = n.fecha_novedad
    GROUP BY n.id_tienda_destino, cal.anio_mes
)
SELECT
    cp.id_ciclo, cp.id_tienda, d.nombre_tienda, ci.nombre_ciudad, z.nombre_zona,
    cp.anio_mes, cp.estado AS estado_ciclo, d.personas_presupuesto,

    ia.planta_requerida_personas AS planta_sugerida_ia,
    ia.costo_recargos_extras_cop AS recargos_sugerido_ia_cop,
    ia.costo_laboral_total_cop AS costo_total_sugerido_ia_cop,

    adm.planta_requerida_personas AS planta_propuesta_admin,
    adm.costo_recargos_extras_cop AS recargos_propuesta_admin_cop,
    adm.costo_laboral_total_cop AS costo_total_propuesta_admin_cop,
    adm.comentario_sustento AS sustento_administrador,

    dir.planta_requerida_personas AS planta_aprobada_director,
    dir.costo_recargos_extras_cop AS recargos_aprobado_director_cop,
    dir.costo_laboral_total_cop AS costo_total_aprobado_director_cop,
    dir.comentario_sustento AS sustento_director,

    COALESCE(nov.total_novedades_mes, 0) AS total_novedades_intrames,
    COALESCE(nov.sobrecosto_novedades_cop, 0) AS sobrecosto_novedades_intrames_cop,
    COALESCE(dir.costo_laboral_total_cop, adm.costo_laboral_total_cop, ia.costo_laboral_total_cop, 0)
        + COALESCE(nov.sobrecosto_novedades_cop, 0) AS costo_real_proyectado_cierre_cop
FROM ciclo_programacion_mes cp
JOIN dim_tienda d ON d.id_tienda = cp.id_tienda
JOIN dim_ciudad ci ON ci.id_ciudad = d.id_ciudad
JOIN dim_zona z ON z.id_zona = ci.id_zona
LEFT JOIN escenario_programacion ia
    ON ia.id_ciclo = cp.id_ciclo AND ia.tipo_escenario = 'SUGERIDO_IA' AND ia.es_version_activa = TRUE
LEFT JOIN escenario_programacion adm
    ON adm.id_ciclo = cp.id_ciclo AND adm.tipo_escenario = 'PROPUESTA_ADMIN' AND adm.es_version_activa = TRUE
LEFT JOIN escenario_programacion dir
    ON dir.id_ciclo = cp.id_ciclo AND dir.tipo_escenario = 'AJUSTE_DIRECTOR' AND dir.es_version_activa = TRUE
LEFT JOIN novedades_mes nov
    ON nov.id_tienda = cp.id_tienda AND nov.anio_mes = cp.anio_mes;

CREATE UNIQUE INDEX IF NOT EXISTS uq_mv_comp_escenarios_ciclo
    ON mv_comparativo_escenarios_mes(id_ciclo);

-- Diccionario Semántico Nativo para consultas Text-to-SQL del Agente IA
COMMENT ON MATERIALIZED VIEW mv_matriz_estrategica_mensual IS
'Vista maestra mensual por punto de venta para el Agente IA. Contiene ventas POS en COP, costo laboral en COP, margen ponderado (0-100%), punto de equilibrio mensual en COP y clasificación en los 4 cuadrantes de la Matriz Estratégica.';

COMMENT ON COLUMN mv_matriz_estrategica_mensual.cuadrante_estrategico IS
'Clasificación oficial: ESTRELLA_EFICIENTE (nómina <=12% y margen >=22%), RIESGO_COMERCIAL_MARGEN (margen <22% o ventas bajo punto de equilibrio; acción: impulsar mix RX/OTC), OPTIMIZAR_MALLA_LABORAL (nómina >12%; acción: recortar recargos nocturnos/valle), ZONA_CRITICA_DOBLE (ambos incumplidos).';

COMMENT ON MATERIALIZED VIEW mv_comparativo_escenarios_mes IS
'Vista comparativa mensual por tienda de los 3 escenarios de turnos (SUGERIDO_IA, PROPUESTA_ADMIN, AJUSTE_DIRECTOR), planta óptima vs aprobada y sobrecosto por novedades intra-mes (ausencias, reemplazos y apoyos).';

COMMIT;