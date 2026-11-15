"""Role scoping and request-state aggregation for the personal dashboard."""

from datetime import UTC, datetime, timedelta

import pytest

from app.models.alerta_sistema import AlertaSistema


@pytest.mark.asyncio
async def test_my_dashboard_requests(client, uow, as_user, operator_user, admin_user):
    now = datetime.now(UTC)

    async def seed_request(owner, tipo, estado, created, detalle):
        alert = await uow.alertas.create_auth_alert(
            tipo=tipo,
            severidad="INFO",
            detalle=detalle,
            payload={"items": [], "usuarioId": str(owner)},
            id_usuario_solicitante=owner,
        )
        request = await uow.solicitudes.for_alert(alert.id)
        request.created_at = alert.created_at = created
        if estado != "PENDIENTE":
            await uow.alertas.claim_for_resolution(alert.id, estado, admin_user.id, None)

    for estado in ("PENDIENTE", "APROBADA", "RECHAZADA", "CANCELADA", "VENCIDA"):
        await seed_request(operator_user.id, "DESPACHO_PENDIENTE", estado, now, estado)
    await seed_request(admin_user.id, "DESPACHO_PENDIENTE", "PENDIENTE", now, "Excluded")
    await seed_request(
        operator_user.id, "DESPACHO_PENDIENTE", "PENDIENTE", now - timedelta(days=8), "Excluded"
    )
    uow.session.add(
        AlertaSistema(
            tipo="STOCK_MINIMO",
            estado="PENDIENTE",
            detalle="Excluded",
            fecha_evaluacion_dia=now.date(),
            created_at=now,
            id_usuario_solicitante=operator_user.id,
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
