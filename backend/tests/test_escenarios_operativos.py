import sys
from pathlib import Path
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.main import app  # noqa: E402

client = TestClient(app)


def test_retrocompatibilidad_curva_consolidada():
    resp = client.get("/api/curva-horaria/905?anio_mes=Q1")
    assert resp.status_code == 200
    data = resp.json()
    assert data["escenario_aplicado"]["codigo_escenario"] == "CONSOLIDADO"
    assert len(data["curva_horaria"]) == 24
    assert "promedio_ventas_cop" in data["curva_horaria"][0]
    assert "colaboradores_sugeridos" in data["curva_horaria"][0]


def test_catalogo_escenarios_24h_vs_diurna():
    r_905 = client.get("/api/tiendas/905/escenarios-operativos")
    assert r_905.status_code == 200
    esc_905 = r_905.json()["escenarios"]
    assert len(esc_905) == 8

    r_45 = client.get("/api/tiendas/45/escenarios-operativos")
    assert r_45.status_code == 200
    esc_45 = r_45.json()["escenarios"]
    assert len(esc_45) == 2
    assert all(e["tipo_servicio"] == "DIURNO" for e in esc_45)


def test_bloque_continuo_nocturno_cruza_medianoche():
    # Tienda 905 en NOCT_DOMINGO_A_FESTIVO: inicia 20:00 domingo -> cierra 09:00 lunes festivo (13 horas continuas)
    resp = client.get("/api/curva-horaria/905?escenario=NOCT_DOMINGO_A_FESTIVO")
    assert resp.status_code == 200
    body = resp.json()
    meta = body["escenario_aplicado"]
    curva = body["curva_horaria"]

    assert meta["cruza_medianoche"] is True
    assert meta["umbral_venta_hora_cop"] == 450000.0
    assert meta["origen_umbral"] == "SINTETICO_PROVISIONAL"
    assert meta["horas_bloque"] == 13
    assert len(curva) == 13
    assert curva[0]["hora"] == "20:00" and curva[0]["es_dia_siguiente"] is False
    assert curva[4]["hora"] == "00:00" and curva[4]["es_dia_siguiente"] is True
    assert curva[-1]["hora"] == "08:00" and curva[-1]["es_dia_siguiente"] is True


def test_tienda_no_24h_rechaza_escenario_nocturno():
    resp = client.get("/api/curva-horaria/45?escenario=NOCT_HABIL_A_HABIL")
    assert resp.status_code == 404
