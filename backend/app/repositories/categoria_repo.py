from __future__ import annotations

from sqlalchemy import func, select

from app.models.categoria import Categoria
from app.repositories.base_repo import BaseRepository


class CategoriaRepository(BaseRepository[Categoria]):
    model = Categoria

    async def list_active(
        self, search: str | None = None, limit: int | None = None
    ) -> list[Categoria]:
        stmt = select(Categoria).where(Categoria.activo.is_(True))
        if search:
            stmt = stmt.where(Categoria.nombre.ilike(f"%{search}%"))
        stmt = stmt.order_by(Categoria.nombre, Categoria.id)
        if limit is not None:
            stmt = stmt.limit(limit)
        result = await self.session.execute(stmt)
        return list(result.scalars().all())

    async def find_by_nombre(self, nombre: str) -> Categoria | None:
        result = await self.session.execute(select(Categoria).where(Categoria.nombre == nombre))
        return result.scalar_one_or_none()

    async def find_by_prefijo(self, prefijo: str) -> Categoria | None:
        result = await self.session.execute(
            select(Categoria)
            .where(func.upper(Categoria.prefijo_codigo) == prefijo.upper())
            .order_by(Categoria.activo.desc(), Categoria.id)
            .limit(1)
        )
        return result.scalar_one_or_none()
