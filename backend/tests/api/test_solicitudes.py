"""The new request API and all operation types using the relational source of truth."""

import uuid
from datetime import date
from decimal import Decimal

import pytest
from sqlalchemy import select

from app.models.alerta_sistema import AlertaSistema
from app.models.categoria import Categoria
from app.models.despacho import Despacho, DespachoLinea
from app.models.lote import Lote
from app.models.movimiento_kardex import MovimientoKardex
from app.models.producto import Producto
from app.models.proveedor import Proveedor
from app.models.solicitud import Solicitud
from app.schemas.ingress import StockIngressBatchCreate
from app.services.ingress_service import IngressService


async def seed(uow, user):
    category = await uow.categorias.add(Categoria(nombre=str(uuid.uuid4())))
    supplier = await uow.proveedores.add(Proveedor(nombre=f"Proveedor {uuid.uuid4()}"))
    product = await uow.productos.add(
        Producto(
            codigo=str(uuid.uuid4()),
            nombre="Producto solicitud",
            id_categoria=category.id,
            stock_actual=5,
            stock_minimo=0,
            costo_promedio_ponderado=Decimal("2"),
        )
    )
    lot = await uow.lotes.add(
        Lote(
            id_producto=product.id,
            cantidad_inicial=10,
            cantidad_actual=5,
            unidades_por_caja=2,
            costo_unitario=Decimal("2.0000"),
            costo_total=Decimal("20.0000"),
        )
    )
    note = await uow.despachos.add(
        Despacho(
            estado="EJECUTADO",
            id_usuario=user.id,
            destino="Bodega",
            total_unidades=5,
            total_costo=Decimal("10"),
        ),
        [],
    )
    line = DespachoLinea(
        id_despacho=note.id,
        id_producto=product.id,
        id_lote=lot.id,
        cantidad=5,
        unidad_presentacion="unidad",
        cantidad_presentacion=5,
        costo_unitario=Decimal("2"),
    )
    uow.session.add(line)
    await uow.commit()
    return product, lot, supplier, note, line


@pytest.mark.parametrize("kind", ["INGRESO", "INGRESO_LOTE", "DESPACHO", "AJUSTE", "DEVOLUCION"])
async def test_every_operation_approves_from_rows(
    client, uow, as_user, operator_user, admin_user, kind
):
    product, lot, supplier, note, line = await seed(uow, admin_user)
    as_user(operator_user)
    if kind == "INGRESO":
        response = await client.post(
            "/api/v1/stock-ingress",
            json={
                "productoId": str(product.id),
                "proveedorId": str(supplier.id),
                "cantidadCajas": 1,
                "unidadesPorCaja": 2,
                "costoTotal": "4.00",
            },
        )
    elif kind == "INGRESO_LOTE":
        response = await client.post(
            "/api/v1/stock-ingress/batch",
            json={
                "header": {"numeroFactura": "F-29"},
                "lineas": [
                    {
                        "productoId": str(product.id),
                        "cantidadCajas": 1,
                        "unidadesPorCaja": 2,
                        "costoUnitario": "2.00",
                    }
                ],
            },
        )
    elif kind == "DESPACHO":
        cart = (await client.post("/api/v1/dispatch-carts")).json()["data"]["cartId"]
        await client.post(
            f"/api/v1/dispatch-carts/{cart}/items",
            json={"productId": str(product.id), "cantidad": 2},
        )
        response = await client.post(
            f"/api/v1/dispatch-carts/{cart}/checkout", json={"destino": "Bodega"}
        )
    elif kind == "AJUSTE":
        response = await client.post(
            "/api/v1/ajustes",
            json={
                "loteId": str(lot.id),
                "cantidad": -2,
                "motivo": "CONTEO",
                "detalle": "Inventario",
            },
        )
    else:
        response = await client.post(
            "/api/v1/devoluciones",
            json={
                "despachoId": str(note.id),
                "lineaId": str(line.id),
                "cantidad": 2,
                "motivo": "Sobrante",
            },
        )
    assert response.status_code in (200, 201), response.text
    alert_id = uuid.UUID(response.json()["data"]["alertaId"])
    request = await uow.solicitudes.for_alert(alert_id)
    assert request.tipo == ("INGRESO" if kind == "INGRESO_LOTE" else kind)
    assert request.estado == "PENDIENTE" and len(request.versiones) == 1
    assert request.versiones[0].lineas[0].id_producto == product.id
    await uow.session.refresh(product)
    assert product.stock_actual == 5
    before = (await client.get(f"/api/v1/alerts/{alert_id}/detail")).json()["data"]
    assert before["lineas"][0]["productoId"] == str(product.id)
    assert isinstance(before["totalCosto"], str)
    as_user(admin_user)
    result = await client.post(f"/api/v1/alerts/{alert_id}/approve")
    assert result.status_code == 200, result.text
    request = await uow.solicitudes.for_alert(alert_id)
    alert = await uow.alertas.find_by_id(alert_id)
    await uow.session.refresh(alert)
    await uow.session.refresh(product)
    assert request.estado == alert.estado == "APROBADA"
    assert request.id_usuario_resolutor == alert.id_usuario_resolutor == admin_user.id
    assert request.fecha_resolucion == alert.fecha_resolucion
    assert product.stock_actual == (3 if kind in ("DESPACHO", "AJUSTE") else 7)
    movements = (
        await uow.session.scalars(
            select(MovimientoKardex).where(MovimientoKardex.id_producto == product.id)
        )
    ).all()
    assert len(movements) == 1 and movements[0].id_usuario_autoriza == admin_user.id
    if kind == "DESPACHO":
        assert (await uow.despachos.get(request.id_despacho)).estado == "EJECUTADO"
    if kind == "DEVOLUCION":
        await uow.session.refresh(line)
        assert line.cantidad_devuelta == 2


async def test_request_filters_pagination_and_roles(
    client, uow, as_user, admin_user, operator_user, viewer_user
):
    product, _, supplier, _, _ = await seed(uow, admin_user)
    body = StockIngressBatchCreate.model_validate(
        {
            "header": {"proveedorId": str(supplier.id), "numeroFactura": "F-29"},
            "lineas": [{"productoId": str(product.id), "cantidadCajas": 1, "costoTotal": "3.00"}],
        }
    )
    own = await IngressService(uow).register_batch(body, operator_user.id, "OPERATOR")
    other = await IngressService(uow).register_batch(body, admin_user.id, "OPERATOR")
    own_request = await uow.solicitudes.for_alert(uuid.UUID(own["alertaId"]))
    other_request = await uow.solicitudes.for_alert(uuid.UUID(other["alertaId"]))
    await uow.alertas.claim_for_resolution(
        uuid.UUID(other["alertaId"]), "RECHAZADA", admin_user.id, "Duplicada"
    )
    await uow.commit()
    as_user(admin_user)
    data = (await client.get("/api/v1/solicitudes?limit=1")).json()
    assert data["meta"] == {"page": 1, "limit": 1, "total": 2}
    second = (await client.get("/api/v1/solicitudes?limit=1&page=2")).json()
    assert data["data"][0]["id"] != second["data"][0]["id"]
    filters = {
        "tipo": "INGRESO",
        "estado": "PENDIENTE",
        "solicitante": str(operator_user.id),
        "proveedor": str(supplier.id),
        "producto": str(product.id),
        "desde": date.today().isoformat(),
        "hasta": date.today().isoformat(),
    }
    for key, value in filters.items():
        result = (await client.get("/api/v1/solicitudes", params={key: value})).json()["data"]
        expected_count = 1 if key in ("estado", "solicitante") else 2
        assert len(result) == expected_count, (key, result)
    assert (await client.get("/api/v1/solicitudes", params=filters)).json()["data"][0]["id"] == str(
        own_request.id
    )
    for key, value in {
        "tipo": "AJUSTE",
        "estado": "VENCIDA",
        "proveedor": str(uuid.uuid4()),
        "producto": str(uuid.uuid4()),
        "desde": "2999-01-01",
        "hasta": "2000-01-01",
    }.items():
        assert (await client.get("/api/v1/solicitudes", params={key: value})).json()["data"] == []
    as_user(operator_user)
    own_page = (await client.get("/api/v1/solicitudes")).json()
    assert own_page["meta"]["total"] == 1
    assert own_page["data"][0]["id"] == str(own_request.id)
    assert (
        await client.get("/api/v1/solicitudes", params={"solicitante": str(admin_user.id)})
    ).json()["data"] == []
    detail = (await client.get(f"/api/v1/solicitudes/{own_request.id}")).json()["data"]
    assert detail["referencia"].startswith("SOL-") and detail["versionActual"] == 1
    assert detail["versiones"][0]["lineas"][0]["productoNombre"] == product.nombre
    assert (await client.get(f"/api/v1/solicitudes/{other_request.id}")).status_code == 403
    assert (await client.get(f"/api/v1/solicitudes/{uuid.uuid4()}")).status_code == 404
    as_user(viewer_user)
    assert (await client.get("/api/v1/solicitudes")).status_code == 403
    assert (await client.get(f"/api/v1/solicitudes/{own_request.id}")).status_code == 403
    as_user(admin_user)
    for query in (
        "limit=0",
        "limit=201",
        "page=0",
        "tipo=INVALIDO",
        "estado=INVALIDO",
        "desde=2026-12-01&hasta=2026-01-01",
    ):
        assert (await client.get(f"/api/v1/solicitudes?{query}")).status_code == 422


async def test_solicitudes_require_authentication(client):
    assert (await client.get("/api/v1/solicitudes")).status_code == 401


async def test_claim_uses_request_state_and_mirrors_inbox(uow, operator_user, admin_user):
    alert = await uow.alertas.create_auth_alert(
        tipo="DESPACHO_PENDIENTE",
        severidad="INFO",
        detalle="State",
        payload={"items": [], "usuarioId": str(operator_user.id)},
        id_usuario_solicitante=operator_user.id,
    )
    request = await uow.solicitudes.for_alert(alert.id)
    alert.estado = "RECHAZADA"  # Deliberately inconsistent legacy/inbox state.
    await uow.session.flush()
    assert await uow.solicitudes.claim_for_resolution(
        alert.id, "CANCELADA", operator_user.id, "Cancelada"
    )
    await uow.session.refresh(request)
    await uow.session.refresh(alert)
    assert request.estado == alert.estado == "CANCELADA"
    assert request.motivo_resolucion == alert.motivo_resolucion == "Cancelada"
    alert.estado = "PENDIENTE"
    await uow.session.flush()
    assert not await uow.solicitudes.claim_for_resolution(alert.id, "APROBADA", admin_user.id, None)
    assert (
        await uow.session.scalar(select(Solicitud.estado).where(Solicitud.id == request.id))
    ) == "CANCELADA"
    assert (
        await uow.session.scalar(select(AlertaSistema.estado).where(AlertaSistema.id == alert.id))
        == "PENDIENTE"
    )


async def test_approval_replays_latest_version(client, uow, as_user, operator_user, admin_user):
    from app.models.solicitud import SolicitudLinea, SolicitudVersion

    product, _, _, _, _ = await seed(uow, admin_user)
    as_user(operator_user)
    created = await client.post(
        "/api/v1/stock-ingress",
        json={"productoId": str(product.id), "cantidadCajas": 1, "costoTotal": "2.00"},
    )
    alert_id = uuid.UUID(created.json()["data"]["alertaId"])
    request = await uow.solicitudes.for_alert(alert_id)
    version = SolicitudVersion(
        id_solicitud=request.id,
        numero=2,
        id_usuario=operator_user.id,
        comentario="Cantidad corregida",
    )
    uow.session.add(version)
    await uow.session.flush()
    uow.session.add(
        SolicitudLinea(
            id_version=version.id,
            orden=0,
            grupo=0,
            id_producto=product.id,
            cantidad=4,
            unidad_presentacion="caja",
            cantidad_presentacion=2,
            unidades_por_caja=2,
            costo_total=Decimal("8.00"),
            costo_total_original=Decimal("8.00"),
        )
    )
    request.version_actual = 2
    request.total_unidades = 4
    request.total_costo = Decimal("8.00")
    await uow.commit()
    as_user(admin_user)
    result = await client.post(f"/api/v1/alerts/{alert_id}/approve")
    assert result.status_code == 200, result.text
    assert result.json()["data"]["cantidadUnidades"] == 4
    request = await uow.solicitudes.for_alert(alert_id)
    detail = (await client.get(f"/api/v1/solicitudes/{request.id}")).json()["data"]
    assert [v["numero"] for v in detail["versiones"]] == [1, 2]
    assert detail["versiones"][0]["lineas"][0]["cantidad"] == 1
    assert detail["versiones"][1]["lineas"][0]["cantidad"] == 4
