from __future__ import annotations

from sqlalchemy import select

from app.models.proveedor import Proveedor
from app.repositories.base_repo import BaseRepository


class ProveedorRepository(BaseRepository[Proveedor]):
    model = Proveedor

    async def list_active(
        self, search: str | None = None, limit: int | None = None
    ) -> list[Proveedor]:
        stmt = select(Proveedor).where(Proveedor.activo.is_(True))
        if search:
            stmt = stmt.where(Proveedor.nombre.ilike(f"%{search}%"))
        stmt = stmt.order_by(Proveedor.nombre, Proveedor.id)
        if limit is not None:
            stmt = stmt.limit(limit)
        result = await self.session.execute(stmt)
        return list(result.scalars().all())
