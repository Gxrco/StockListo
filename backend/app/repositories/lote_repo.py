from __future__ import annotations

import uuid
from datetime import date
from zoneinfo import ZoneInfo

from sqlalchemy import or_, select
from sqlalchemy.orm import selectinload

from app.core.clock import DEFAULT_TIME_ZONE, business_today
from app.models.lote import Lote
from app.repositories.base_repo import BaseRepository


class LoteRepository(BaseRepository[Lote]):
    model = Lote

    async def get_for_update(self, id: uuid.UUID) -> Lote | None:
        # FOR NO KEY UPDATE serializes stock writers while allowing FK key-share locks.
        result = await self.session.execute(
            select(Lote)
            .where(Lote.id == id)
            .with_for_update(key_share=True)
            .execution_options(populate_existing=True)
        )
        return result.scalar_one_or_none()

    async def list_active_for_product(
        self, producto_id: uuid.UUID, *, today: date | None = None
    ) -> list[Lote]:
        """Returns active lots ordered FEFO (expiry ASC NULLS LAST, ingress ASC)."""
        # Direct callers without operation context use the platform's default calendar.
        if today is None:
            today = business_today(ZoneInfo(DEFAULT_TIME_ZONE))
        result = await self.session.execute(
            select(Lote)
            .where(
                Lote.id_producto == producto_id,
                Lote.cantidad_actual > 0,
                Lote.activo.is_(True),
                or_(Lote.fecha_vencimiento.is_(None), Lote.fecha_vencimiento >= today),
            )
            .order_by(Lote.fecha_vencimiento.asc().nullslast(), Lote.fecha_ingreso.asc())
        )
        return list(result.scalars().all())

    async def list_for_product(
        self, producto_id: uuid.UUID, active_only: bool = False
    ) -> list[Lote]:
        stmt = (
            select(Lote)
            .options(selectinload(Lote.proveedor))
            .where(Lote.id_producto == producto_id)
        )
        if active_only:
            stmt = stmt.where(Lote.cantidad_actual > 0, Lote.activo.is_(True))
        result = await self.session.execute(
            stmt.order_by(Lote.fecha_vencimiento.asc().nullslast(), Lote.fecha_ingreso.asc())
        )
        return list(result.scalars().all())
