"""Kardex repository — append-only reads and inserts."""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import func, literal, select, tuple_
from sqlalchemy.orm import selectinload

from app.models.movimiento_kardex import MovimientoKardex
from app.models.usuario import Usuario
from app.repositories.base_repo import BaseRepository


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

    async def list_with_running_balance(
        self,
        producto_id: uuid.UUID,
        from_dt: datetime,
        to_dt: datetime,
        cursor: tuple[datetime, uuid.UUID] | datetime | None = None,
        limit: int = 50,
    ) -> list[dict]:
        """Window over the complete product ledger, then filter/page outside it.

        Thus the opening at any cursor includes all quantities through that exact
        (timestamp, id) position, including earlier rows at the same timestamp.
        A legacy timestamp cursor retains its historical exclusive semantics.
        """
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
        stmt = (
            select(ledger, Usuario.nombre.label("autorizador_nombre"))
            .outerjoin(Usuario, ledger.c.id_usuario_autoriza == Usuario.id)
            .where(
                ledger.c.fecha_movimiento >= from_dt,
                ledger.c.fecha_movimiento <= to_dt,
            )
        )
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
                **row,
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
