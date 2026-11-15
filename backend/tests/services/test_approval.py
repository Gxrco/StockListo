"""Approval atomicity, attribution and re-validation on PostgreSQL."""

from __future__ import annotations

import asyncio
import uuid
from datetime import date, timedelta
from decimal import Decimal

import pytest
from sqlalchemy import func, select

import app.api.v1.routers.alerts as alerts_router
from app.core.problems import Problem, server_error
from app.core.security import CurrentUser
from app.models.categoria import Categoria
from app.models.lote import Lote
from app.models.movimiento_kardex import MovimientoKardex
from app.models.producto import Producto
from app.models.usuario import Usuario
from app.services.dispatch_service import DispatchService
from app.services.ingress_service import IngressService


async def seed(uow):
    usuario = await uow.usuarios.add(
        Usuario(
            nombre="Resolutor",
            email=f"{uuid.uuid4().hex}@test.dev",
            hashed_password="unused",
            rol="ADMIN",
            activo=True,
        )
    )
    categoria = await uow.categorias.add(Categoria(nombre=f"T-07 {uuid.uuid4().hex}"))
    producto = await uow.productos.add(
        Producto(
            codigo=uuid.uuid4().hex,
            nombre="Producto T-07",
            unidad_base="unidad",
            id_categoria=categoria.id,
            stock_actual=0,
            stock_minimo=0,
            costo_promedio_ponderado=Decimal("0"),
        )
    )
    await uow.commit()
    return producto.id, usuario.id


def ingreso(producto_id, usuario_id, **changes):
    return {
        "producto_id": producto_id,
        "usuario_id": usuario_id,
        "proveedor_id": None,
        "cantidad_cajas": 2,
        "unidades_por_caja": 5,
        "costo_total": Decimal("20"),
        "costo_unitario": None,
        "fecha_vencimiento": None,
        "numero_factura": None,
        "descripcion": None,
        **changes,
    }


async def pending(uow, producto_id, usuario_id):
    result = await IngressService(uow).register(
        **ingreso(producto_id, usuario_id), usuario_role="OPERATOR"
    )
    return uuid.UUID(result["alertaId"])


def current(usuario_id):
    return CurrentUser(id=str(usuario_id), role="ADMIN", email="admin@test.dev")


async def assert_stock(uow, producto_id, stock, movimientos):
    producto = await uow.productos.find_by_id(producto_id)
    await uow.session.refresh(producto)
    assert producto.stock_actual == stock
    for model in (Lote, MovimientoKardex):
        count = await uow.session.scalar(
            select(func.count()).select_from(model).where(model.id_producto == producto_id)
        )
        assert count == movimientos


async def test_second_approval_returns_conflict(client, uow, as_user, admin_user):
    producto_id, usuario_id = await seed(uow)
    as_user(admin_user)
    alerta_id = await pending(uow, producto_id, usuario_id)
    path = f"/api/v1/alerts/{alerta_id}/approve"
    first = await client.post(path)
    assert first.status_code == 200
    second = await client.post(path)
    assert second.status_code == 409
    assert second.json()["type"] == "conflict"
    await assert_stock(uow, producto_id, 10, 1)
    alerta = await uow.alertas.find_by_id(alerta_id)
    await uow.session.refresh(alerta)
    assert alerta.id_usuario_resolutor == admin_user.id
    assert alerta.fecha_resolucion is not None
    assert alerta.motivo_resolucion is None


async def test_concurrent_approvals_execute_once(two_sessions, monkeypatch):
    first, second = two_sessions
    async with first() as uow:
        producto_id, usuario_id = await seed(uow)
        alerta_id = await pending(uow, producto_id, usuario_id)

    # Each route owns a distinct connection. Both read the pending snapshot before
    # either can claim it, exercising the conditional UPDATE under contention.
    barrier = asyncio.Barrier(2)
    from app.repositories.alerta_repo import AlertaRepository

    original = AlertaRepository.claim_for_resolution

    async def synchronized_claim(self, *args):
        await barrier.wait()
        return await original(self, *args)

    monkeypatch.setattr(AlertaRepository, "claim_for_resolution", synchronized_claim)

    async def approve(factory):
        monkeypatch.setattr(alerts_router, "AsyncUnitOfWork", factory)
        try:
            return await alerts_router.approve_alert(alerta_id, current(usuario_id))
        except Problem as exc:
            return exc

    results = await asyncio.wait_for(asyncio.gather(approve(first), approve(second)), timeout=10)
    assert sum(isinstance(result, dict) for result in results) == 1
    problems = [result for result in results if isinstance(result, Problem)]
    assert [(p.type, p.status) for p in problems] == [("conflict", 409)]
    async with first() as uow:
        await assert_stock(uow, producto_id, 10, 1)
        request = await uow.solicitudes.for_alert(alerta_id)
        alert = await uow.alertas.find_by_id(alerta_id)
        assert request.estado == alert.estado == "APROBADA"
        assert request.fecha_resolucion == alert.fecha_resolucion


@pytest.mark.parametrize("failure", ["claim", "commit"])
async def test_failed_resolution_rolls_back_durably(two_sessions, monkeypatch, failure):
    first, second = two_sessions
    async with first() as uow:
        producto_id, usuario_id = await seed(uow)
        alerta_id = await pending(uow, producto_id, usuario_id)

    class FailingUnitOfWork(first):
        async def __aenter__(self):
            await super().__aenter__()
            if failure == "claim":
                original = self.alertas.claim_for_resolution

                async def fail_claim(*args):
                    assert await original(*args)
                    raise server_error("Fallo de prueba al reclamar")

                self.alertas.claim_for_resolution = fail_claim
            return self

        async def commit(self):
            # Flush proves that stock, lot, Kardex and claim have all been written
            # within the same transaction before simulating a failed commit.
            await self.session.flush()
            raise server_error("Fallo de prueba al confirmar")

    monkeypatch.setattr(alerts_router, "AsyncUnitOfWork", FailingUnitOfWork)
    with pytest.raises(Problem, match="Fallo de prueba"):
        await alerts_router.approve_alert(alerta_id, current(usuario_id))

    async with second() as uow:
        await assert_stock(uow, producto_id, 0, 0)
        alerta = await uow.alertas.find_by_id(alerta_id)
        assert alerta.estado == "PENDIENTE"
        assert alerta.id_usuario_resolutor is None
        assert alerta.fecha_resolucion is None
        assert alerta.motivo_resolucion is None
        request = await uow.solicitudes.for_alert(alerta_id)
        assert request.estado == "PENDIENTE" and request.fecha_resolucion is None

    # A fresh approval succeeds: no operation escaped the failed transaction.
    monkeypatch.setattr(alerts_router, "AsyncUnitOfWork", first)
    await alerts_router.approve_alert(alerta_id, current(usuario_id))
    async with second() as uow:
        await assert_stock(uow, producto_id, 10, 1)


async def test_expired_ingress_is_revalidated(client, uow, as_user):
    producto_id, usuario_id = await seed(uow)
    as_user(await uow.usuarios.find_by_id(usuario_id))
    alerta_id = await pending(uow, producto_id, usuario_id)
    alerta = await uow.alertas.find_by_id(alerta_id)
    payload = await uow.solicitudes.payload_for_alert(alerta.id)
    payload["fechaVencimiento"] = (date.today() - timedelta(days=1)).isoformat()
    solicitud = await uow.solicitudes.for_alert(alerta.id)
    solicitud.versiones[0].lineas[0].fecha_vencimiento = date.fromisoformat(
        payload["fechaVencimiento"]
    )
    await uow.commit()
    response = await client.post(f"/api/v1/alerts/{alerta_id}/approve")
    assert response.status_code == 422
    assert response.json()["type"] == "validation_error"
    await assert_stock(uow, producto_id, 0, 0)
    await uow.session.refresh(alerta)
    assert alerta.estado == "PENDIENTE"
    assert alerta.fecha_resolucion is None


@pytest.mark.parametrize("body", [None, {}, {"motivo": "Factura incorrecta"}])
async def test_rejection_records_resolution(client, uow, as_user, admin_user, body):
    producto_id, usuario_id = await seed(uow)
    as_user(admin_user)
    alerta_id = await pending(uow, producto_id, usuario_id)
    path = f"/api/v1/alerts/{alerta_id}/reject"
    response = await client.post(path, json=body) if body is not None else await client.post(path)
    assert response.status_code == 200
    await assert_stock(uow, producto_id, 0, 0)
    alerta = await uow.alertas.find_by_id(alerta_id)
    await uow.session.refresh(alerta)
    assert alerta.estado == "RECHAZADA"
    assert alerta.id_usuario_resolutor == admin_user.id
    assert alerta.fecha_resolucion is not None
    assert alerta.motivo_resolucion == (body or {}).get("motivo")
    archived = await client.get("/api/v1/alerts?archived=true")
    serialized = next(a for a in archived.json()["data"] if a["id"] == str(alerta_id))
    assert serialized["resolutorId"] == str(admin_user.id)
    assert serialized["resolutorNombre"] == admin_user.nombre
    assert serialized["fechaResolucion"] is not None
    assert serialized["motivoResolucion"] == (body or {}).get("motivo")
    repeated = await client.post(path)
    assert repeated.status_code == 409


async def test_concurrent_ingresses_sum_stock_and_cost(two_sessions, monkeypatch):
    first, second = two_sessions
    async with first() as uow:
        producto_id, usuario_id = await seed(uow)

    from app.repositories.producto_repo import ProductoRepository

    original = ProductoRepository.get_for_update
    barrier = asyncio.Barrier(2)

    async def synchronized_lock(self, *args):
        await barrier.wait()
        return await original(self, *args)

    monkeypatch.setattr(ProductoRepository, "get_for_update", synchronized_lock)

    async def register(factory, costo):
        async with factory() as uow:
            return await IngressService(uow).register(
                **ingreso(producto_id, usuario_id, costo_total=Decimal(costo)), usuario_role="ADMIN"
            )

    await asyncio.wait_for(
        asyncio.gather(register(first, "20"), register(second, "40")), timeout=10
    )
    async with first() as uow:
        await assert_stock(uow, producto_id, 20, 2)
        producto = await uow.productos.find_by_id(producto_id)
        assert producto.costo_promedio_ponderado == Decimal("3.0000")


@pytest.mark.parametrize("inactive", ["producto", "lote"])
async def test_dispatch_approval_rejects_inactive_entities(client, uow, as_user, inactive):
    producto_id, usuario_id = await seed(uow)
    as_user(await uow.usuarios.find_by_id(usuario_id))
    await IngressService(uow).register(**ingreso(producto_id, usuario_id), usuario_role="ADMIN")
    service = DispatchService(uow)
    cart = await service.create_cart(usuario_id)
    await service.add_item(cart["cartId"], producto_id, 1, "unidad", usuario_id)
    queued = await service.checkout(cart["cartId"], usuario_id, "OPERATOR")
    if inactive == "producto":
        entity = await uow.productos.find_by_id(producto_id)
    else:
        entity = (await uow.lotes.list_for_product(producto_id))[0]
    entity.activo = False
    await uow.commit()
    response = await client.post(f"/api/v1/alerts/{queued['alertaId']}/approve")
    assert response.status_code == (422 if inactive == "producto" else 409)
    assert response.json()["type"] == (
        "validation_error" if inactive == "producto" else "out_of_stock"
    )
    await assert_stock(uow, producto_id, 10, 1)
    alerta = await uow.alertas.find_by_id(uuid.UUID(queued["alertaId"]))
    await uow.session.refresh(alerta)
    assert alerta.estado == "PENDIENTE"
    assert alerta.fecha_resolucion is None


async def test_dispatch_approval_reallocates_inactive_lot(client, uow, as_user):
    producto_id, usuario_id = await seed(uow)
    as_user(await uow.usuarios.find_by_id(usuario_id))
    await IngressService(uow).register(**ingreso(producto_id, usuario_id), usuario_role="ADMIN")
    service = DispatchService(uow)
    cart = await service.create_cart(usuario_id)
    item = await service.add_item(cart["cartId"], producto_id, 1, "unidad", usuario_id)
    queued = await service.checkout(cart["cartId"], usuario_id, "OPERATOR")
    original = await uow.lotes.find_by_id(uuid.UUID(item["lotes"][0]["loteId"]))
    original.activo = False
    await IngressService(uow).register(**ingreso(producto_id, usuario_id), usuario_role="ADMIN")
    alternative = next(
        lot for lot in await uow.lotes.list_for_product(producto_id) if lot.id != original.id
    )
    response = await client.post(f"/api/v1/alerts/{queued['alertaId']}/approve")
    assert response.status_code == 200
    await uow.session.refresh(original)
    await uow.session.refresh(alternative)
    assert original.cantidad_actual == 10
    assert alternative.cantidad_actual == 9
    movements = (
        await uow.session.scalars(
            select(MovimientoKardex).where(
                MovimientoKardex.id_despacho == uuid.UUID(queued["despachoId"])
            )
        )
    ).all()
    assert [(movement.id_lote, movement.cantidad) for movement in movements] == [
        (alternative.id, -1)
    ]
