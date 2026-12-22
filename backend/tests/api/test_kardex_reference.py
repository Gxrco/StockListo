"""The Kardex reference is something a person can look up, never an internal id."""

from __future__ import annotations

import csv
import io
import uuid
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from decimal import Decimal

from httpx import AsyncClient

from app.db.uow import AsyncUnitOfWork
from app.models.categoria import Categoria
from app.models.despacho import Despacho
from app.models.movimiento_kardex import MovimientoKardex
from app.models.producto import Producto
from app.models.usuario import Usuario


async def test_reference_is_readable_in_list_and_export(
    uow: AsyncUnitOfWork, client: AsyncClient, as_user: Callable, viewer_user: Usuario
) -> None:
    category = await uow.categorias.add(Categoria(nombre=f"Ref-{uuid.uuid4()}"))
    product = await uow.productos.add(
        Producto(
            codigo=f"REF-{uuid.uuid4()}",
            nombre="Producto",
            unidad_base="unidad",
            id_categoria=category.id,
        )
    )
    note = Despacho(
        estado="EJECUTADO",
        id_usuario=viewer_user.id,
        destino="Destino reservado",
        total_unidades=3,
        total_costo=Decimal("3"),
    )
    uow.session.add(note)
    await uow.session.flush()
    rows = [
        ("INGRESO", 10, "FAC-1", None, None),
        ("INGRESO", 5, None, None, None),
        ("DESPACHO", -3, str(uuid.uuid4()), None, note.id),
        ("DEVOLUCION", 1, f"DEV-{note.numero}", "Sobrante", note.id),
        ("AJUSTE", -1, str(uuid.uuid4()), "CONTEO: faltante: caja 2", None),
        ("AJUSTE", -1, str(uuid.uuid4()), "DANO", None),
    ]
    start = datetime(2026, 12, 1, 12, tzinfo=UTC)
    for index, (tipo, cantidad, referencia, descripcion, id_despacho) in enumerate(rows):
        uow.session.add(
            MovimientoKardex(
                id_producto=product.id,
                id_usuario=viewer_user.id,
                tipo=tipo,
                cantidad=cantidad,
                costo_unitario=Decimal("1"),
                saldo_post_movimiento=0,
                referencia=referencia,
                descripcion=descripcion,
                id_despacho=id_despacho,
                fecha_movimiento=start + timedelta(minutes=index),
            )
        )
    await uow.session.flush()
    as_user(viewer_user)

    nota = f"Nota #{note.numero}"
    expected = ["FAC-1", None, nota, nota, "Conteo físico: faltante: caja 2", "Daño"]
    url = f"/api/v1/kardex/products/{product.id}"
    listed = await client.get(url)
    assert listed.status_code == 200
    assert [row["referencia"] for row in listed.json()["data"]] == expected
    assert "Destino reservado" not in listed.text

    exported = await client.get(f"{url}/export")
    assert exported.status_code == 200
    found = [row["Referencia"] for row in csv.DictReader(io.StringIO(exported.text))]
    assert found == [value or "" for value in expected]
