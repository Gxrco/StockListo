"""Dispatch read authorization, filters, pagination and detail envelope."""

import uuid
from decimal import Decimal

from app.models.despacho import Despacho


async def make_note(uow, user, estado="PENDIENTE"):
    return await uow.despachos.add(
        Despacho(
            estado=estado,
            id_usuario=user.id,
            destino="Hospital",
            total_unidades=2,
            total_costo=Decimal("3.5"),
        ),
        [],
    )


async def test_operator_sees_only_own_notes(client, uow, as_user, operator_user, admin_user):
    own = await make_note(uow, operator_user)
    other = await make_note(uow, admin_user)
    await uow.commit()
    as_user(operator_user)
    response = await client.get("/api/v1/despachos?estado=PENDIENTE&limit=1")
    assert response.status_code == 200
    assert response.json()["meta"] == {"page": 1, "limit": 1, "total": 1}
    assert response.json()["data"][0]["id"] == str(own.id)
    detail = await client.get(f"/api/v1/despachos/{own.id}")
    assert detail.status_code == 200
    assert detail.json()["data"]["lineas"] == []
    assert detail.json()["data"]["solicitudId"] is None
    assert detail.json()["data"]["solicitudReferencia"] is None
    assert response.json()["data"][0]["solicitudId"] is None
    assert Decimal(detail.json()["data"]["totalCosto"]) == Decimal("3.5")
    assert (await client.get(f"/api/v1/despachos/{other.id}")).status_code == 404
    assert (await client.get(f"/api/v1/despachos/{uuid.uuid4()}")).status_code == 404


async def test_admin_all_and_filters(client, uow, as_user, operator_user, admin_user):
    own = await make_note(uow, operator_user)
    other = await make_note(uow, admin_user, "RECHAZADO")
    await uow.commit()
    as_user(admin_user)
    response = await client.get("/api/v1/despachos?limit=200")
    ids = {row["id"] for row in response.json()["data"]}
    assert {str(own.id), str(other.id)} <= ids
    rejected = await client.get("/api/v1/despachos?estado=RECHAZADO")
    assert all(row["estado"] == "RECHAZADO" for row in rejected.json()["data"])
    assert (await client.get("/api/v1/despachos?desde=2999-01-01")).json()["data"] == []
    assert (
        await client.get("/api/v1/despachos?desde=2026-02-01&hasta=2026-01-01")
    ).status_code == 422
    assert (await client.get("/api/v1/despachos?estado=OTRO")).status_code == 422
    assert (await client.get("/api/v1/despachos?limit=201")).status_code == 422


async def test_viewer_forbidden(client, as_user, viewer_user):
    as_user(viewer_user)
    assert (await client.get("/api/v1/despachos")).status_code == 403
    assert (await client.get(f"/api/v1/despachos/{uuid.uuid4()}")).status_code == 403


async def test_checkout_and_approval_share_persistent_note(
    client, uow, as_user, operator_user, admin_user
):
    from app.models.categoria import Categoria
    from app.models.lote import Lote
    from app.models.producto import Producto

    category = await uow.categorias.add(Categoria(nombre=f"API nota {uuid.uuid4().hex}"))
    product = await uow.productos.add(
        Producto(
            codigo=uuid.uuid4().hex,
            nombre="Nota API",
            id_categoria=category.id,
            stock_actual=5,
            stock_minimo=0,
        )
    )
    lot = await uow.lotes.add(
        Lote(
            id_producto=product.id,
            cantidad_inicial=5,
            cantidad_actual=5,
            unidades_por_caja=1,
            costo_total=Decimal("2.5"),
            costo_unitario=Decimal("0.5"),
        )
    )
    await uow.commit()
    as_user(operator_user)
    created = await client.post("/api/v1/dispatch-carts")
    cart_id = created.json()["data"]["cartId"]
    added = await client.post(
        f"/api/v1/dispatch-carts/{cart_id}/items",
        json={"productId": str(product.id), "cantidad": 3},
    )
    assert added.status_code == 201
    checkout = await client.post(
        f"/api/v1/dispatch-carts/{cart_id}/checkout",
        json={"destino": "Sala 1", "observaciones": "Entrega"},
    )
    assert checkout.status_code == 200
    result = checkout.json()["data"]
    note_id = result["despachoId"]
    detail = (await client.get(f"/api/v1/despachos/{note_id}")).json()["data"]
    assert detail["estado"] == "PENDIENTE"
    request = await uow.solicitudes.for_alert(uuid.UUID(result["alertaId"]))
    assert detail["solicitudId"] == str(request.id)
    assert detail["solicitudReferencia"] == f"SOL-{request.numero}"
    listing = (await client.get("/api/v1/despachos")).json()["data"]
    listed = next(row for row in listing if row["id"] == note_id)
    assert listed["solicitudId"] == detail["solicitudId"]
    assert listed["solicitudReferencia"] == detail["solicitudReferencia"]
    assert detail["destino"] == "Sala 1"
    assert detail["observaciones"] == "Entrega"
    assert detail["lineas"][0]["loteId"] == str(lot.id)
    as_user(admin_user)
    approved = await client.post(f"/api/v1/alerts/{result['alertaId']}/approve")
    assert approved.status_code == 200
    assert approved.json()["data"]["despachoId"] == note_id
    detail = (await client.get(f"/api/v1/despachos/{note_id}")).json()["data"]
    assert detail["estado"] == "EJECUTADO"
    assert detail["solicitudId"] == str(request.id)
    assert detail["usuarioAutorizaId"] == str(admin_user.id)
    assert detail["fechaEjecucion"] is not None
    await uow.session.refresh(product)
    assert product.stock_actual == 2
    assert (await client.post(f"/api/v1/alerts/{result['alertaId']}/approve")).status_code == 409
