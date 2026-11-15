"""Service decisions use the cached database policy and exact monetary totals."""

import uuid
from decimal import Decimal
from unittest.mock import AsyncMock

import pytest

import app.services.dispatch_service as dispatch_module
import app.services.ingress_service as ingress_module
from app.core.policy import load_policy
from app.models.categoria import Categoria
from app.models.lote import Lote
from app.models.producto import Producto
from app.services.dispatch_service import DispatchService
from app.services.ingress_service import IngressService


async def seed(uow, cost=Decimal("1")):
    categoria = await uow.categorias.add(Categoria(nombre=uuid.uuid4().hex))
    producto = await uow.productos.add(
        Producto(
            codigo=uuid.uuid4().hex,
            nombre="Política",
            id_categoria=categoria.id,
            stock_actual=20,
            stock_minimo=0,
        )
    )
    lote = await uow.lotes.add(
        Lote(
            id_producto=producto.id,
            cantidad_inicial=20,
            cantidad_actual=20,
            unidades_por_caja=2,
            costo_unitario=cost,
            costo_total=cost * 20,
        )
    )
    await uow.commit()
    return producto, lote


async def make_cart(service, producto, user):
    cart_id = (await service.create_cart(user.id))["cartId"]
    # Two lines exercise aggregation and one policy load for the whole request.
    for _ in range(2):
        await service.add_item(cart_id, producto.id, 1, "caja", user.id, user.rol)
    return cart_id


@pytest.mark.parametrize(
    "threshold,queued",
    [("0.4001", False), ("0.4000", True), ("0.3999", True)],
)
async def test_admin_amount_threshold_is_decimal(uow, admin_user, monkeypatch, threshold, queued):
    producto, lote = await seed(uow, Decimal("0.1000"))
    cfg = await uow.config.get_or_create()
    cfg.despacho_auth_umbral_monto = Decimal(threshold)
    await uow.commit()
    loader = AsyncMock(wraps=load_policy)
    monkeypatch.setattr(dispatch_module, "load_policy", loader)
    service = DispatchService(uow)
    cart_id = await make_cart(service, producto, admin_user)
    result = await service.checkout(cart_id, admin_user.id, "ADMIN")

    loader.assert_awaited_once_with(uow)
    assert result["requiresAuthorization"] is queued
    assert result["totalUnidades"] == 4
    assert Decimal(result["totalCosto"]) == Decimal("0.4000")
    assert lote.cantidad_actual == (20 if queued else 16)
    if queued:
        alerta = await uow.alertas.find_by_id(uuid.UUID(result["alertaId"]))
        assert (await uow.solicitudes.payload_for_alert(alerta.id))["totalCosto"] == "0.4000"


@pytest.mark.parametrize(
    "costo_total,costo_unitario", [(Decimal("0.60"), None), (None, Decimal("0.10"))]
)
async def test_operator_ingress_executes_when_disabled(
    uow, operator_user, monkeypatch, costo_total, costo_unitario
):
    producto, _ = await seed(uow)
    cfg = await uow.config.get_or_create()
    cfg.requerir_auth_ingreso_operador = False
    await uow.commit()
    loader = AsyncMock(wraps=load_policy)
    decision = ingress_module.needs_authorization
    captured = []

    def check(role, operation, units, amount, policy):
        captured.append((role, operation, units, amount))
        return decision(role, operation, units, amount, policy)

    monkeypatch.setattr(ingress_module, "load_policy", loader)
    monkeypatch.setattr(ingress_module, "needs_authorization", check)
    result = await IngressService(uow).register(
        producto_id=producto.id,
        usuario_id=operator_user.id,
        usuario_role="OPERATOR",
        proveedor_id=None,
        cantidad_cajas=2,
        unidades_por_caja=3,
        costo_total=costo_total,
        costo_unitario=costo_unitario,
        fecha_vencimiento=None,
        numero_factura=None,
        descripcion=None,
    )
    loader.assert_awaited_once_with(uow)
    assert captured == [("OPERATOR", "INGRESO", 6, Decimal("0.60"))]
    assert isinstance(captured[0][3], Decimal)
    assert result["cantidadUnidades"] == 6
    assert producto.stock_actual == 26


async def test_patch_changes_next_checkout_without_restart(uow, client, as_user, admin_user):
    producto, _ = await seed(uow)
    as_user(admin_user)
    service = DispatchService(uow)
    first = await make_cart(service, producto, admin_user)
    result = await client.post(f"/api/v1/dispatch-carts/{first}/checkout")
    assert result.status_code == 200
    assert result.json()["data"]["requiresAuthorization"] is False

    response = await client.patch("/api/v1/config", json={"despachoAuthUmbralMonto": "3.9999"})
    assert response.status_code == 200
    second = await make_cart(service, producto, admin_user)
    result = await client.post(f"/api/v1/dispatch-carts/{second}/checkout")
    assert result.status_code == 200
    assert result.json()["data"]["requiresAuthorization"] is True


async def test_admin_unit_threshold_queues_even_with_dispatch_toggle_off(uow, admin_user):
    producto, _ = await seed(uow)
    cfg = await uow.config.get_or_create()
    cfg.requerir_auth_despacho = False
    cfg.despacho_auth_umbral_unidades = 4
    await uow.commit()
    service = DispatchService(uow)
    cart_id = await make_cart(service, producto, admin_user)
    result = await service.checkout(cart_id, admin_user.id, "ADMIN")
    assert result["requiresAuthorization"] is True
    assert producto.stock_actual == 20
