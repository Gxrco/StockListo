"""Human lot metadata on cart, approval-preview and dispatch-note wire payloads."""

import json
import uuid
from datetime import UTC, date, datetime
from decimal import Decimal

import pytest
import pytest_asyncio

from app.models.categoria import Categoria
from app.models.lote import Lote
from app.models.producto import Producto
from app.services.dispatch_service import DispatchService

LABEL_FIELDS = {"numeroFactura", "fechaVencimiento", "fechaIngreso"}


@pytest_asyncio.fixture
async def labeled_product(uow):
    category = await uow.categorias.add(Categoria(nombre=f"Lot labels {uuid.uuid4()}"))
    product = await uow.productos.add(
        Producto(
            codigo=uuid.uuid4().hex,
            nombre="Producto con lotes",
            id_categoria=category.id,
            stock_actual=20,
            stock_minimo=0,
        )
    )
    lots = []
    for invoice, expiry in [("FAC-001", date(2099, 1, 13)), (None, None)]:
        lots.append(
            await uow.lotes.add(
                Lote(
                    id_producto=product.id,
                    numero_factura=invoice,
                    fecha_vencimiento=expiry,
                    fecha_ingreso=datetime(2026, 11, 12, 18, tzinfo=UTC),
                    cantidad_inicial=10,
                    cantidad_actual=10,
                    unidades_por_caja=2,
                    costo_total=Decimal("12.50"),
                    costo_unitario=Decimal("1.25"),
                )
            )
        )
    await uow.commit()
    return product, lots


def assert_labels(entry, lot):
    assert entry["loteId"] == str(lot.id)
    assert entry["numeroFactura"] == lot.numero_factura
    assert entry["fechaVencimiento"] == (
        lot.fecha_vencimiento.isoformat() if lot.fecha_vencimiento else None
    )
    assert datetime.fromisoformat(entry["fechaIngreso"]) == lot.fecha_ingreso


@pytest.mark.parametrize("manual", [False, True])
async def test_cart_lots_include_labels(
    client, as_user, operator_user, labeled_product, redis_client, manual
):
    product, lots = labeled_product
    as_user(operator_user)
    created = await client.post("/api/v1/dispatch-carts")
    cart_id = created.json()["data"]["cartId"]
    body = {"productId": str(product.id), "cantidad": 12}
    if manual:
        body["lotes"] = [
            {"loteId": str(lots[0].id), "cantidad": 6},
            {"loteId": str(lots[1].id), "cantidad": 6},
        ]
    else:
        body.update(unit="caja", cantidad=6)
    added = await client.post(f"/api/v1/dispatch-carts/{cart_id}/items", json=body)
    assert added.status_code == 201
    line = added.json()["data"]
    assert len(line["lotes"]) == 2
    for entry, lot in zip(line["lotes"], lots, strict=True):
        assert_labels(entry, lot)
    fetched = await client.get(f"/api/v1/dispatch-carts/{cart_id}")
    assert fetched.status_code == 200
    assert fetched.json()["data"]["items"][0]["lotes"] == line["lotes"]

    # A pre-label Redis snapshot remains usable and is enriched on read.
    for entry in line["lotes"]:
        for field in LABEL_FIELDS:
            entry.pop(field)
    await redis_client.hset(f"cart:{cart_id}:items", line["lineId"], json.dumps(line))
    fetched = await client.get(f"/api/v1/dispatch-carts/{cart_id}")
    assert fetched.status_code == 200
    for entry, lot in zip(fetched.json()["data"]["items"][0]["lotes"], lots, strict=True):
        assert_labels(entry, lot)


async def test_preview_and_dispatch_note_labels(
    client, uow, as_user, operator_user, admin_user, labeled_product
):
    product, lots = labeled_product
    as_user(operator_user)
    cart_id = (await client.post("/api/v1/dispatch-carts")).json()["data"]["cartId"]
    added = await client.post(
        f"/api/v1/dispatch-carts/{cart_id}/items",
        json={"productId": str(product.id), "cantidad": 12},
    )
    assert added.status_code == 201
    checkout = await client.post(
        f"/api/v1/dispatch-carts/{cart_id}/checkout", json={"destino": "Hospital"}
    )
    assert checkout.status_code == 200
    result = checkout.json()["data"]
    assert result["requiresAuthorization"] is True
    preview_response = await client.get(f"/api/v1/alerts/{result['alertaId']}/detail")
    assert preview_response.status_code == 200
    preview = preview_response.json()["data"]["preview"]["lines"][0]
    for key in ("lotesOriginales", "lotesActuales"):
        assert len(preview[key]) == 2
        for entry, lot in zip(preview[key], lots, strict=True):
            assert_labels(entry, lot)
    for executed in (False, True):
        if executed:
            as_user(admin_user)
            approved = await client.post(f"/api/v1/alerts/{result['alertaId']}/approve")
            assert approved.status_code == 200
        note = await client.get(f"/api/v1/despachos/{result['despachoId']}")
        assert note.status_code == 200
        lines = note.json()["data"]["lineas"]
        assert len(lines) == 2
        by_id = {str(lot.id): lot for lot in lots}
        for line in lines:
            assert_labels(line, by_id[line["loteId"]])


@pytest.mark.parametrize("missing_original", [False, True])
async def test_preview_enriches_old_snapshot_and_replacement(
    uow, labeled_product, missing_original
):
    product, lots = labeled_product
    lots[0].activo = False
    await uow.commit()
    original_id = str(uuid.uuid4()) if missing_original else str(lots[0].id)
    original = {"loteId": original_id, "cantidad": 2, "costoUnitario": "1.25"}
    payload = {
        "items": [
            {
                "productoId": str(product.id),
                "cantidad": 2,
                "lotes": [original],
            }
        ]
    }
    preview = await DispatchService(uow).preview_payload(payload)
    line = preview["lines"][0]
    assert line["cambio"] is True
    assert preview["ejecutable"] is True
    if missing_original:
        assert {key: line["lotesOriginales"][0][key] for key in LABEL_FIELDS} == dict.fromkeys(
            LABEL_FIELDS
        )
    else:
        assert_labels(line["lotesOriginales"][0], lots[0])
    assert_labels(line["lotesActuales"][0], lots[1])
    assert payload["items"][0]["lotes"] == [original]
    assert not LABEL_FIELDS.intersection(original)
