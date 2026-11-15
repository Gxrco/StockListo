"""Role scoping and request-state aggregation for the personal dashboard."""

from datetime import UTC, datetime, timedelta

import pytest

from app.models.alerta_sistema import AlertaSistema


@pytest.mark.asyncio
async def test_my_dashboard_requests(client, uow, as_user, operator_user, admin_user):
    now = datetime.now(UTC)
    for estado in ("PENDIENTE", "APROBADA", "RECHAZADA", "CANCELADA", "VENCIDA"):
        uow.session.add(
            AlertaSistema(
                tipo="INGRESO_PENDIENTE",
                estado=estado,
                detalle=estado,
                fecha_evaluacion_dia=now.date(),
                created_at=now,
                id_usuario_solicitante=operator_user.id,
            )
        )
    for owner, tipo, created in (
        (admin_user.id, "DESPACHO_PENDIENTE", now),
        (operator_user.id, "STOCK_MINIMO", now),
        (operator_user.id, "INGRESO_PENDIENTE", now - timedelta(days=8)),
    ):
        uow.session.add(
            AlertaSistema(
                tipo=tipo,
                estado="PENDIENTE",
                detalle="Excluded",
                fecha_evaluacion_dia=created.date(),
                created_at=created,
                id_usuario_solicitante=owner,
            )
        )
    await uow.commit()
    as_user(operator_user)
    response = await client.get("/api/v1/reports/my-dashboard")
    assert response.status_code == 200
    data = response.json()["data"]
    assert data["solicitudesSemana"] == dict.fromkeys(
        ("PENDIENTE", "APROBADA", "RECHAZADA", "CANCELADA", "VENCIDA"), 1
    )
    assert len(data["ultimasSolicitudes"]) == 5
    assert all(row["detalle"] != "Excluded" for row in data["ultimasSolicitudes"])


@pytest.mark.asyncio
async def test_my_dashboard_viewer_omits_activity(client, as_user, viewer_user):
    as_user(viewer_user)
    response = await client.get("/api/v1/reports/my-dashboard")
    assert response.status_code == 200
    assert set(response.json()["data"]) == {
        "productosStockBajo",
        "lotesPorVencer",
        "diasAnticipacionVencimiento",
    }


@pytest.mark.asyncio
async def test_my_dashboard_admin_allowed(client, as_user, admin_user):
    as_user(admin_user)
    response = await client.get("/api/v1/reports/my-dashboard")
    assert response.status_code == 200
    assert "movimientosHoy" in response.json()["data"]


@pytest.mark.asyncio
async def test_my_dashboard_requires_auth(client):
    assert (await client.get("/api/v1/reports/my-dashboard")).status_code == 401
