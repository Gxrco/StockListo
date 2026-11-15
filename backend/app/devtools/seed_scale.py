"""Seed a migrated, disposable *_scale database.

Run from backend: python -m app.devtools.seed_scale --database-url URL [--reset]
Existing application rows require --reset, which clears them before reseeding.
"""

from __future__ import annotations

import argparse
import asyncio
import uuid
from datetime import UTC, datetime, timedelta
from decimal import Decimal

from sqlalchemy import func, insert, select, text, update
from sqlalchemy.engine import URL, make_url
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app.core.security import hash_password
from app.db.session import async_session_factory
from app.models import (
    AlertaSistema,
    Base,
    Categoria,
    Lote,
    MovimientoKardex,
    Producto,
    Proveedor,
    Solicitud,
    SolicitudLinea,
    SolicitudVersion,
    Usuario,
)
from app.repositories.solicitud_repo import convertir_payload


def scale_url(database_url: str) -> URL:
    url = make_url(database_url)
    if not (url.database or "").endswith("_scale"):
        raise ValueError("Refusing to seed: database name must end in _scale.")
    if "database" in url.query:
        raise ValueError("Pass the database in the URL path, not in query parameters.")
    if url.get_backend_name() != "postgresql":
        raise ValueError("The scale seed requires PostgreSQL.")
    return url.set(drivername="postgresql+asyncpg")


async def insert_rows(session: AsyncSession, model: type[Base], rows: list[dict]) -> None:
    # Bound each batch below asyncpg's parameter limit, including the wide line table.
    for start in range(0, len(rows), 500):
        await session.execute(insert(model), rows[start : start + 500])


async def populate(session: AsyncSession) -> None:
    now = datetime.now(UTC).replace(microsecond=0)
    user_id = uuid.uuid4()
    await insert_rows(
        session,
        Usuario,
        [
            dict(
                id=user_id,
                nombre="Scale Admin",
                email="admin@stocklisto.scale",
                hashed_password=hash_password("ScaleOnly1234!"),
                rol="ADMIN",
                activo=True,
            )
        ],
    )
    category_ids = [uuid.uuid4() for _ in range(20)]
    supplier_ids = [uuid.uuid4() for _ in range(10)]
    await insert_rows(
        session,
        Categoria,
        [dict(id=id_, nombre=f"Scale categoría {i:02}") for i, id_ in enumerate(category_ids)],
    )
    await insert_rows(
        session,
        Proveedor,
        [dict(id=id_, nombre=f"Scale proveedor {i:02}") for i, id_ in enumerate(supplier_ids)],
    )
    products, lots, movements = [], [], []
    # Exactly 50,000 rows, of which 10,000 share the first product.
    counts = [10000] + [8 + (i < 8) for i in range(4999)]
    for i, count in enumerate(counts):
        product_id, lot_id = uuid.uuid4(), uuid.uuid4()
        cost = Decimal(100 + i % 100) / 100
        stock = 100 if count % 2 == 0 else 101
        products.append(
            dict(
                id=product_id,
                codigo=f"SCL-{i:05}",
                nombre=f"Scale producto {i // 2:05}",
                id_categoria=category_ids[i % 20],
                stock_actual=stock,
                stock_minimo=100 if i % 5 == 0 else 10,
                costo_promedio_ponderado=cost,
            )
        )
        lots.append(
            dict(
                id=lot_id,
                id_producto=product_id,
                id_proveedor=supplier_ids[i % 10],
                cantidad_inicial=101,
                cantidad_actual=stock,
                unidades_por_caja=1,
                costo_total=cost * 101,
                costo_unitario=cost,
                fecha_vencimiento=now.date() + timedelta(days=i % 90 - 10),
                fecha_ingreso=now - timedelta(days=30),
                numero_factura=f"SCL-{i:05}",
            )
        )
        # Keep equal-time rows in ledger order when Kardex breaks ties by UUID.
        movement_base = uuid.uuid4().int & ~0xFFFF
        for j in range(count):
            movements.append(
                dict(
                    id=uuid.UUID(int=movement_base + j),
                    id_producto=product_id,
                    id_lote=lot_id,
                    id_usuario=user_id,
                    tipo="INGRESO" if j == 0 else "AJUSTE",
                    cantidad=101 if j == 0 else (-1 if j % 2 else 1),
                    costo_unitario=cost,
                    saldo_post_movimiento=101 if j % 2 == 0 else 100,
                    fecha_movimiento=now - timedelta(minutes=(count - j) // 10),
                    referencia=f"SCL-{i:05}",
                )
            )
    await insert_rows(session, Producto, products)
    await insert_rows(session, Lote, lots)
    await insert_rows(session, MovimientoKardex, movements)

    alerts, requests, versions, lines = [], [], [], []
    states = ("PENDIENTE", "DEVUELTA", "APROBADA", "RECHAZADA", "CANCELADA", "VENCIDA")
    kinds = ("INGRESO", "DESPACHO", "AJUSTE")
    for i in range(2000):
        product, lot = products[i], lots[i]
        kind, state = kinds[i % 3], states[(i // 3) % 6]
        cost_wire = str(product["costo_promedio_ponderado"])
        item = dict(
            productoId=str(product["id"]),
            productoNombre=product["nombre"],
            costoUnitario=cost_wire,
            cantidad=1,
            cantidadCajas=1,
            unidadesPorCaja=1,
            loteId=str(lot["id"]),
            motivo="Conteo de escala",
        )
        payload = (
            dict(
                items=[
                    {
                        **item,
                        "lotes": [dict(loteId=str(lot["id"]), cantidad=1, costoUnitario=cost_wire)],
                    }
                ],
                destino="Bodega escala",
            )
            if kind == "DESPACHO"
            else {**item, "proveedorId": str(supplier_ids[i % 10]), "numeroFactura": f"SOL-SCL-{i}"}
        )
        payload.update(tipo=kind, usuarioId=str(user_id))
        alert = dict(
            id=uuid.uuid4(),
            tipo=f"{kind}_PENDIENTE",
            severidad="WARNING",
            detalle=f"Solicitud de escala {i}",
            id_usuario_solicitante=user_id,
            estado=state,
            leida=state != "PENDIENTE",
            fecha_evaluacion_dia=now.date(),
            created_at=now - timedelta(minutes=i // 10),
        )
        if state in ("APROBADA", "RECHAZADA", "CANCELADA", "VENCIDA"):
            alert.update(
                id_usuario_resolutor=user_id,
                fecha_resolucion=now,
                motivo_resolucion="Resolución de escala",
            )
        request, version, snapshot = convertir_payload(payload, alert)
        request["version_actual"] = 2
        old_version_id = uuid.uuid4()
        versions.extend([{**version, "id": old_version_id}, {**version, "numero": 2}])
        lines.extend(
            [{**line, "id": uuid.uuid4(), "id_version": old_version_id} for line in snapshot]
        )
        lines.extend(snapshot)
        if state == "DEVUELTA":
            versions.append(
                {
                    **version,
                    "id": uuid.uuid4(),
                    "numero": -1,
                    "comentario": "Revisar cantidades de escala",
                }
            )
        alerts.append(alert)
        requests.append(request)
    for i, product in enumerate(products[:400]):
        alerts.append(
            dict(
                id=uuid.uuid4(),
                tipo="STOCK_MINIMO",
                severidad="CRITICAL" if i % 2 else "WARNING",
                detalle="Alerta de escala",
                id_producto=product["id"],
                estado="PENDIENTE",
                leida=False,
                fecha_evaluacion_dia=now.date(),
                created_at=now,
            )
        )
    # Break the FK cycle: insert inbox rows, requests, then link the inbox back.
    await insert_rows(session, AlertaSistema, alerts)
    await insert_rows(session, Solicitud, requests)
    await insert_rows(session, SolicitudVersion, versions)
    await insert_rows(session, SolicitudLinea, lines)
    await session.execute(
        update(AlertaSistema), [dict(id=s["id_alerta"], id_solicitud=s["id"]) for s in requests]
    )


async def seed(database_url: str, reset: bool = False) -> None:
    url = scale_url(database_url)  # Validate before creating any engine or session.
    engine = create_async_engine(url)
    try:
        async with async_session_factory(bind=engine) as session, session.begin():
            # Preserve migration-owned configuration; never drop/recreate the schema.
            tables = [
                table
                for table in Base.metadata.sorted_tables
                if table.name != "configuracion_sistema"
            ]
            occupied = [
                table.name
                for table in tables
                if await session.scalar(select(func.count()).select_from(table))
            ]
            if occupied and not reset:
                raise ValueError(
                    "Database contains application rows; rerun with --reset to replace them."
                )
            if reset:
                names = ", ".join(
                    engine.dialect.identifier_preparer.quote(table.name) for table in tables
                )
                await session.execute(text(f"TRUNCATE TABLE {names} RESTART IDENTITY CASCADE"))
            await populate(session)
            counts = {
                table.name: await session.scalar(select(func.count()).select_from(table))
                for table in tables
            }
        print(f"Scale seed complete: {url.database}")
        for name, count in sorted(counts.items()):
            print(f"  {name}: {count}")
    finally:
        await engine.dispose()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database-url", required=True)
    parser.add_argument(
        "--reset", action="store_true", help="Clear application rows before seeding"
    )
    args = parser.parse_args()
    try:
        asyncio.run(seed(args.database_url, args.reset))
    except ValueError as exc:
        parser.exit(2, f"{exc}\n")


if __name__ == "__main__":
    main()
