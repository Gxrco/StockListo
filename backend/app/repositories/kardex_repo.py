"""Kardex repository — append-only reads and inserts."""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator
from datetime import datetime
from typing import Any

from sqlalchemy import func, literal, select, tuple_
from sqlalchemy.orm import aliased, selectinload
from sqlalchemy.sql import Select, Subquery

from app.models.despacho import Despacho
from app.models.lote import Lote
from app.models.movimiento_kardex import MovimientoKardex
from app.models.usuario import Usuario
from app.repositories.base_repo import BaseRepository

_MOTIVOS = {
    "CONTEO": "Conteo físico",
    "DANO": "Daño",
    "PERDIDA": "Pérdida",
    "VENCIMIENTO": "Vencimiento",
    "OTRO": "Otro",
}


def _with_readable_reference(row: dict[str, Any]) -> dict[str, Any]:
    """Replace stored internal ids (cart, adjustment) with something a person can look up.

    Dispatches and returns show their note number; adjustments show the reason. The note's
    destination is left out on purpose: any role reads the Kardex, but not every note.
    """
    numero = row.pop("despacho_numero")
    if numero is not None:
        row["referencia"] = f"Nota #{numero}"
    elif row["tipo"] == "AJUSTE" and row["descripcion"]:
        motivo, separator, detalle = row["descripcion"].partition(": ")
        row["referencia"] = f"{_MOTIVOS.get(motivo, motivo)}{separator}{detalle}"
    return row


class KardexRepository(BaseRepository[MovimientoKardex]):
    model = MovimientoKardex

    async def append_movement(self, movement: MovimientoKardex) -> MovimientoKardex:
        self.session.add(movement)
        await self.session.flush()
        return movement

    async def get_opening_balance(self, producto_id: uuid.UUID, before: datetime) -> int:
        """Sum of quantities for a product before the given datetime."""
        result = await self.session.execute(
            select(func.coalesce(func.sum(MovimientoKardex.cantidad), 0)).where(
                MovimientoKardex.id_producto == producto_id,
                MovimientoKardex.fecha_movimiento < before,
            )
        )
        return int(result.scalar_one())

    def _ledger_query(
        self,
        producto_id: uuid.UUID,
        from_dt: datetime,
        to_dt: datetime,
    ) -> tuple[Subquery, Select]:
        """Share the full-ledger window between the paged list and unbounded export."""
        movement = MovimientoKardex
        ledger = (
            select(
                *movement.__table__.c,
                func.sum(movement.cantidad)
                .over(order_by=(movement.fecha_movimiento, movement.id), rows=(None, 0))
                .label("saldo_calculado"),
            )
            .where(movement.id_producto == producto_id)
            .subquery()
        )
        usuario = aliased(Usuario)
        stmt = (
            select(
                ledger,
                Usuario.nombre.label("autorizador_nombre"),
                usuario.nombre.label("usuario_nombre"),
                Despacho.numero.label("despacho_numero"),
            )
            .outerjoin(Despacho, ledger.c.id_despacho == Despacho.id)
            .outerjoin(Usuario, ledger.c.id_usuario_autoriza == Usuario.id)
            .outerjoin(usuario, ledger.c.id_usuario == usuario.id)
            .where(
                ledger.c.fecha_movimiento >= from_dt,
                ledger.c.fecha_movimiento <= to_dt,
            )
        )
        return ledger, stmt

    async def export_with_running_balance(
        self, producto_id: uuid.UUID, from_dt: datetime, to_dt: datetime
    ) -> AsyncIterator[dict]:
        ledger, stmt = self._ledger_query(producto_id, from_dt, to_dt)
        stmt = stmt.add_columns(
            Lote.numero_factura.label("lote_numero_factura"),
            Lote.fecha_ingreso.label("lote_fecha_ingreso"),
            Lote.fecha_vencimiento.label("lote_fecha_vencimiento"),
        ).outerjoin(Lote, ledger.c.id_lote == Lote.id)
        result = await self.session.stream(
            stmt.order_by(ledger.c.fecha_movimiento, ledger.c.id).execution_options(yield_per=1000)
        )
        try:
            async for row in result.mappings():
                yield _with_readable_reference(dict(row))
        finally:
            await result.close()

    async def list_with_running_balance(
        self,
        producto_id: uuid.UUID,
        from_dt: datetime,
        to_dt: datetime,
        cursor: tuple[datetime, uuid.UUID] | datetime | None = None,
        limit: int = 50,
    ) -> list[dict]:
        """Filter/page after the window, preserving balances across timestamp ties."""
        ledger, stmt = self._ledger_query(producto_id, from_dt, to_dt)
        if isinstance(cursor, tuple):
            stmt = stmt.where(
                tuple_(ledger.c.fecha_movimiento, ledger.c.id)
                > tuple_(literal(cursor[0]), literal(cursor[1]))
            )
        elif cursor is not None:
            stmt = stmt.where(ledger.c.fecha_movimiento > cursor)
        result = await self.session.execute(
            stmt.order_by(ledger.c.fecha_movimiento, ledger.c.id).limit(limit)
        )
        return [
            {
                **_with_readable_reference(dict(row)),
                "autoaprobada": row["id_usuario"] == row["id_usuario_autoriza"],
            }
            for row in result.mappings()
        ]

    async def list_recent(
        self,
        limit: int = 10,
        from_dt: datetime | None = None,
        to_dt: datetime | None = None,
    ) -> list[MovimientoKardex]:
        q = (
            select(MovimientoKardex)
            .options(
                selectinload(MovimientoKardex.producto), selectinload(MovimientoKardex.usuario)
            )
            .order_by(MovimientoKardex.fecha_movimiento.desc())
            .limit(limit)
        )
        if from_dt:
            q = q.where(MovimientoKardex.fecha_movimiento >= from_dt)
        if to_dt:
            q = q.where(MovimientoKardex.fecha_movimiento <= to_dt)
        result = await self.session.execute(q)
        return list(result.scalars().all())
