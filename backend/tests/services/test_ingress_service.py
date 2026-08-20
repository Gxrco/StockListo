"""IngressService — cost derivation, weighted-average cost, and the pending-alert path."""

from __future__ import annotations

import json
import uuid
from decimal import Decimal

import pytest_asyncio

from app.db.uow import AsyncUnitOfWork
from app.models.categoria import Categoria
from app.models.producto import Producto
from app.models.usuario import Usuario
from app.services.ingress_service import IngressService


@pytest_asyncio.fixture
async def categoria(uow: AsyncUnitOfWork) -> Categoria:
    cat = Categoria(nombre=f"Categoria {uuid.uuid4().hex[:8]}")
    await uow.categorias.add(cat)
    await uow.commit()
    return cat


@pytest_asyncio.fixture
async def producto(uow: AsyncUnitOfWork, categoria: Categoria) -> Producto:
    prod = Producto(
        codigo=f"SKU-{uuid.uuid4().hex[:8]}",
        nombre="Producto de prueba",
        unidad_base="unidad",
        stock_minimo=10,
        stock_actual=0,
        costo_promedio_ponderado=Decimal("0"),
        id_categoria=categoria.id,
    )
    await uow.productos.add(prod)
    await uow.commit()
    return prod


async def test_costo_total_derives_costo_unitario(
    uow: AsyncUnitOfWork, producto: Producto, admin_user: Usuario
) -> None:
    result = await IngressService(uow).register(
        producto_id=producto.id,
        usuario_id=admin_user.id,
        usuario_role="ADMIN",
        proveedor_id=None,
        cantidad_cajas=10,
        unidades_por_caja=12,
        costo_total=Decimal("120.00"),
        costo_unitario=None,
        fecha_vencimiento=None,
        numero_factura="F-001",
        descripcion=None,
    )

    assert result["cantidadUnidades"] == 120
    assert result["costoUnitario"] == "1.0000"
    assert result["costoTotal"] == "120.00"  # costoTotal is stored as given, not requantized


async def test_costo_unitario_derives_costo_total(
    uow: AsyncUnitOfWork, producto: Producto, admin_user: Usuario
) -> None:
    result = await IngressService(uow).register(
        producto_id=producto.id,
        usuario_id=admin_user.id,
        usuario_role="ADMIN",
        proveedor_id=None,
        cantidad_cajas=5,
        unidades_por_caja=10,
        costo_total=None,
        costo_unitario=Decimal("2.50"),
        fecha_vencimiento=None,
        numero_factura="F-002",
        descripcion=None,
    )

    assert result["cantidadUnidades"] == 50
    assert result["costoUnitario"] == "2.50"  # costoUnitario is stored as given, not requantized
    assert result["costoTotal"] == "125.0000"


async def test_weighted_average_cost_recalculates_across_ingresses(
    uow: AsyncUnitOfWork, producto: Producto, admin_user: Usuario
) -> None:
    service = IngressService(uow)

    await service.register(
        producto_id=producto.id,
        usuario_id=admin_user.id,
        usuario_role="ADMIN",
        proveedor_id=None,
        cantidad_cajas=100,
        unidades_por_caja=1,
        costo_total=None,
        costo_unitario=Decimal("10.00"),
        fecha_vencimiento=None,
        numero_factura=None,
        descripcion=None,
    )
    assert producto.stock_actual == 100
    assert producto.costo_promedio_ponderado == Decimal("10.0000")

    await service.register(
        producto_id=producto.id,
        usuario_id=admin_user.id,
        usuario_role="ADMIN",
        proveedor_id=None,
        cantidad_cajas=100,
        unidades_por_caja=1,
        costo_total=None,
        costo_unitario=Decimal("20.00"),
        fecha_vencimiento=None,
        numero_factura=None,
        descripcion=None,
    )
    assert producto.stock_actual == 200
    assert producto.costo_promedio_ponderado == Decimal("15.0000")


async def test_operator_ingress_creates_pending_alert_and_leaves_stock_untouched(
    uow: AsyncUnitOfWork, producto: Producto, operator_user: Usuario
) -> None:
    stock_before = producto.stock_actual
    wac_before = producto.costo_promedio_ponderado

    result = await IngressService(uow).register(
        producto_id=producto.id,
        usuario_id=operator_user.id,
        usuario_role="OPERATOR",
        proveedor_id=None,
        cantidad_cajas=5,
        unidades_por_caja=10,
        costo_total=Decimal("50.00"),
        costo_unitario=None,
        fecha_vencimiento=None,
        numero_factura=None,
        descripcion=None,
    )

    assert result == {"requiresAuthorization": True, "alertaId": result["alertaId"]}
    assert producto.stock_actual == stock_before
    assert producto.costo_promedio_ponderado == wac_before

    alerta = await uow.alertas.find_by_id(uuid.UUID(result["alertaId"]))
    assert alerta is not None
    assert alerta.tipo == "INGRESO_PENDIENTE"
    assert alerta.estado == "PENDIENTE"
    assert alerta.id_producto is None  # auth alerts escape the daily unique constraint

    payload = json.loads(alerta.payload_json or "{}")
    assert payload["productoId"] == str(producto.id)
    assert payload["cantidadCajas"] == 5
