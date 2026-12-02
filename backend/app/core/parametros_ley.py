from decimal import Decimal

JORNADA_MAX_SEMANAL_HORAS = Decimal("42.0")
META_REDUCCION_RECARGOS_PCT = Decimal("25.0")

# Recargos de referencia para simulación en el motor analítico
RECARGO_NOCTURNO_PCT = Decimal("0.35")
RECARGO_DOMINICAL_FESTIVO_PCT = Decimal("0.75")
RECARGO_EXTRA_DIURNA_PCT = Decimal("0.25")
RECARGO_EXTRA_NOCTURNA_PCT = Decimal("0.75")
