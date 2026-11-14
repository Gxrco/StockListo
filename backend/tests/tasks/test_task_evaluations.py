from datetime import date, timedelta
from decimal import Decimal
from uuid import uuid4

import pytest
from sqlalchemy import select

from app.core.policy import POLICY_CACHE_KEY, load_policy
from app.models.alerta_sistema import AlertaSistema
from app.models.categoria import Categoria
from app.models.lote import Lote
from app.models.producto import Producto
from app.tasks.cart_audit import _run as audit
from app.tasks.expiring_lots import _run as expiry
from app.tasks.low_stock import run_low_stock_evaluation


async def seed(uow):
    cat = await uow.categorias.add(Categoria(nombre=f"Task {uuid4()}"))
    prod = await uow.productos.add(
        Producto(
            codigo=f"TASK-{uuid4()}",
            nombre="Prueba",
            id_categoria=cat.id,
            stock_actual=1,
            stock_minimo=10,
            costo_promedio_ponderado=Decimal("1"),
        )
    )
    for days in (1, 2, 3, 8, 9, 20):
        uow.session.add(
            Lote(
                id_producto=prod.id,
                cantidad_inicial=1,
                cantidad_actual=1,
                costo_total=Decimal("1"),
                costo_unitario=Decimal("1"),
                fecha_vencimiento=date.today() + timedelta(days=days),
            )
        )
    await uow.commit()
    return prod


@pytest.mark.parametrize(
    "task,toggle",
    [
        (expiry, "alertas_vencimiento_activas"),
        (run_low_stock_evaluation, "alertas_stock_activas"),
    ],
)
async def test_disabled_evaluation_is_noop(uow, redis_client, task, toggle):
    prod = await seed(uow)
    cfg = await uow.config.get_or_create()
    setattr(cfg, toggle, False)
    await uow.commit()
    await task()
    rows = await uow.session.scalars(
        select(AlertaSistema).where(AlertaSistema.id_producto == prod.id)
    )
    assert list(rows) == []


async def test_expiry_window_and_severity(uow, monkeypatch):
    prod = await seed(uow)
    cfg = await uow.config.get_or_create()
    cfg.dias_anticipacion_vencimiento = 8
    await uow.commit()
    calls = []

    async def capture(self, **kwargs):
        calls.append(kwargs)

    from app.repositories.alerta_repo import AlertaRepository

    monkeypatch.setattr(AlertaRepository, "upsert_for_day", capture)
    await expiry()
    own = [call for call in calls if call["producto_id"] == prod.id]
    assert len(own) == 4
    assert sorted(call["severidad"] for call in own) == [
        "CRITICAL",
        "CRITICAL",
        "WARNING",
        "WARNING",
    ]


async def test_audit_keeps_live_cart_and_collects_dead_fields(redis_client):
    await redis_client.hset("reserva:lote:uno", mapping={"dead": 3, "live": 5})
    await redis_client.hset("reserva:lote:dos", mapping={"dead": 2})
    await redis_client.set("cart:live:meta", "live", ex=60)
    await audit()
    assert await redis_client.hgetall("reserva:lote:uno") == {"live": "5"}
    assert not await redis_client.exists("reserva:lote:dos")
    assert await redis_client.exists("cart:live:meta")


async def test_policy_cache_preserves_decimal_and_has_bounded_ttl(uow, redis_client):
    cfg = await uow.config.get_or_create()
    cfg.despacho_auth_umbral_monto = Decimal("123.45")
    await uow.commit()
    first = await load_policy(uow)
    second = await load_policy(uow)
    assert first == second
    assert second.despacho_auth_umbral_monto == Decimal("123.45")
    assert 0 < await redis_client.ttl(POLICY_CACHE_KEY) <= 60
