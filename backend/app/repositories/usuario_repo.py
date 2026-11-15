from __future__ import annotations

from sqlalchemy import func, or_, select

from app.models.usuario import Usuario
from app.repositories.base_repo import BaseRepository


class UsuarioRepository(BaseRepository[Usuario]):
    model = Usuario

    async def find_by_email(self, email: str) -> Usuario | None:
        result = await self.session.execute(select(Usuario).where(Usuario.email == email))
        return result.scalar_one_or_none()

    async def list_all(self, skip: int = 0, limit: int = 50) -> list[Usuario]:
        result = await self.session.execute(
            select(Usuario).order_by(Usuario.nombre).offset(skip).limit(limit)
        )
        return list(result.scalars().all())

    async def page(
        self,
        page: int = 1,
        limit: int = 50,
        search: str | None = None,
        rol: str | None = None,
        activo: bool | None = None,
    ) -> tuple[list[Usuario], int]:
        stmt = select(Usuario)
        if search:
            term = f"%{search}%"
            stmt = stmt.where(or_(Usuario.nombre.ilike(term), Usuario.email.ilike(term)))
        if rol is not None:
            stmt = stmt.where(Usuario.rol == rol)
        if activo is not None:
            stmt = stmt.where(Usuario.activo == activo)
        total = await self.session.scalar(select(func.count()).select_from(stmt.subquery()))
        rows = await self.session.scalars(
            stmt.order_by(Usuario.nombre, Usuario.id).offset((page - 1) * limit).limit(limit)
        )
        return list(rows), total or 0
