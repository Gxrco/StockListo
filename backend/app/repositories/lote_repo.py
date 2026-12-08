from __future__ import annotations

import uuid

from sqlalchemy import or_, select
from sqlalchemy.orm import selectinload

from app.core.clock import business_today, load_business_tz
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

    async def list_active_for_product(self, producto_id: uuid.UUID) -> list[Lote]:
        """Returns active lots ordered FEFO (expiry ASC NULLS LAST, ingress ASC)."""
        today = business_today(await load_business_tz(self.session))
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
