import uuid
from datetime import date, timedelta

import pytest_asyncio
from sqlalchemy import select

from app.models.alerta_sistema import AlertaSistema
from app.models.categoria import Categoria
from app.models.producto import Producto


@pytest_asyncio.fixture
async def alert_product(uow):
    cat = await uow.categorias.add(Categoria(nombre=f"Alerts {uuid.uuid4()}"))
    prod = await uow.productos.add(
        Producto(
            codigo=str(uuid.uuid4()),
            nombre="Alerts",
            id_categoria=cat.id,
            stock_actual=8,
            stock_minimo=10,
        )
    )
    await uow.commit()
    return prod


async def test_read_alert_refires_only_on_worsening(uow, alert_product):
    async def raise_alert(severity):
        await uow.alertas.upsert_for_day(
            alert_product.id, "STOCK_MINIMO", severity, severity, date.today()
        )

    await raise_alert("WARNING")
    row = (
        await uow.session.scalars(
            select(AlertaSistema).where(AlertaSistema.id_producto == alert_product.id)
        )
    ).one()
    await uow.alertas.mark_read(row.id)
    await raise_alert("WARNING")
    await uow.session.refresh(row)
    assert row.leida and row.estado == "PENDIENTE"
    await raise_alert("CRITICAL")
    await uow.session.refresh(row)
    assert not row.leida and row.estado == "PENDIENTE"
    assert row.severidad == "CRITICAL"
    await uow.alertas.mark_read(row.id)
    await raise_alert("WARNING")
    await uow.session.refresh(row)
    assert row.leida and row.estado == "PENDIENTE"


async def test_read_alert_stays_active_until_resolved_and_reopens_unread(uow, alert_product):
    async def raise_alert():
        await uow.alertas.upsert_for_day(
            alert_product.id, "STOCK_MINIMO", "WARNING", "low", date.today()
        )

    await raise_alert()
    row = (
        await uow.session.scalars(
            select(AlertaSistema).where(AlertaSistema.id_producto == alert_product.id)
        )
    ).one()
    await uow.alertas.mark_all_read()
    await uow.session.refresh(row)
    assert row.leida and row.estado == "PENDIENTE"
    # The condition cleared and then came back on the same day.
    row.estado = "RESUELTA"
    await uow.session.flush()
    await raise_alert()
    await uow.session.refresh(row)
    assert not row.leida and row.estado == "PENDIENTE"


async def test_today_closes_yesterday(uow, alert_product):
    for day in (date.today() - timedelta(days=1), date.today()):
        await uow.alertas.upsert_for_day(alert_product.id, "STOCK_MINIMO", "WARNING", "low", day)
    rows = (
        await uow.session.scalars(
            select(AlertaSistema)
            .where(AlertaSistema.id_producto == alert_product.id)
            .order_by(AlertaSistema.fecha_evaluacion_dia)
        )
    ).all()
    assert [(r.estado, r.leida) for r in rows] == [("RESUELTA", True), ("PENDIENTE", False)]


async def test_authorization_requests_escape_dedup(uow, alert_product, admin_user):
    for _ in range(2):
        await uow.alertas.create_auth_alert(
            tipo="DESPACHO_PENDIENTE",
            severidad="WARNING",
            detalle="request",
            payload={"items": [], "usuarioId": str(admin_user.id)},
            id_usuario_solicitante=admin_user.id,
            id_producto=alert_product.id,
        )
    rows = (
        await uow.session.scalars(
            select(AlertaSistema).where(AlertaSistema.id_usuario_solicitante == admin_user.id)
        )
    ).all()
    assert len(rows) == 2
    assert all(r.id_producto is None for r in rows)


async def test_low_filter_matches_evaluation_including_zero(uow, alert_product):
    alert_product.stock_actual = 0
    await uow.session.flush()
    low = await uow.productos.find_low_stock()
    filtered, _ = await uow.productos.list_paginated(status="low", limit=10000)
    assert alert_product.id in {p.id for p in low}
    assert {p.id for p in low} == {p.id for p in filtered}
