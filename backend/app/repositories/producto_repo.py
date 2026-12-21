from __future__ import annotations

import uuid

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import selectinload
from sqlalchemy.sql.elements import ColumnElement

from app.models.producto import Producto
from app.repositories.base_repo import BaseRepository


def stock_severity(stock_actual: int, stock_minimo: int) -> str:
    return "CRITICAL" if stock_actual * 2 <= stock_minimo else "WARNING"


def low_stock_condition() -> ColumnElement[bool]:
    """Low needs a minimum: with `stock_minimo = 0` nobody asked to be warned.

    Shared by alerts, KPIs, reports and the inventory filter; `is_low_stock` is its twin
    for a loaded product.
    """
    return and_(
        Producto.activo.is_(True),
        Producto.stock_minimo > 0,
        Producto.stock_actual <= Producto.stock_minimo,
    )


def is_low_stock(producto: Producto) -> bool:
    return producto.activo and 0 < producto.stock_minimo >= producto.stock_actual


class ProductoRepository(BaseRepository[Producto]):
    model = Producto

    async def get_for_update(self, id: uuid.UUID) -> Producto | None:
        # FOR NO KEY UPDATE serializes stock writers while allowing FK key-share locks.
        result = await self.session.execute(
            select(Producto)
            .where(Producto.id == id)
            .with_for_update(key_share=True)
            .execution_options(populate_existing=True)
        )
        return result.scalar_one_or_none()

    async def list_paginated(
        self,
        q: str | None = None,
        categoria_id: uuid.UUID | None = None,
        status: str | None = None,
        skip: int = 0,
        limit: int = 50,
        sort: str = "nombre",
        descending: bool = False,
    ) -> tuple[list[Producto], int]:
        stmt = select(Producto).options(selectinload(Producto.categoria))
        if q:
            term = f"%{q}%"
            stmt = stmt.where(or_(Producto.nombre.ilike(term), Producto.codigo.ilike(term)))
        if categoria_id:
            stmt = stmt.where(Producto.id_categoria == categoria_id)
        if status == "active":
            stmt = stmt.where(Producto.activo.is_(True))
        elif status == "inactive":
            stmt = stmt.where(Producto.activo.is_(False))
        elif status == "available":
            stmt = stmt.where(Producto.activo.is_(True), Producto.stock_actual > 0)
        elif status == "low":
            stmt = stmt.where(low_stock_condition())
        elif status == "out":
            stmt = stmt.where(Producto.stock_actual == 0)

        count_stmt = select(func.count()).select_from(stmt.subquery())
        total = (await self.session.execute(count_stmt)).scalar_one()

        column = {
            "nombre": Producto.nombre,
            "codigo": Producto.codigo,
            "stock": Producto.stock_actual,
            "costo": Producto.costo_promedio_ponderado,
        }[sort]
        rows = await self.session.execute(
            stmt.order_by(
                column.desc() if descending else column.asc(), Producto.nombre, Producto.id
            )
            .offset(skip)
            .limit(limit)
        )
        return list(rows.scalars().all()), total

    async def find_with_categoria(self, id: uuid.UUID) -> Producto | None:
        # Eager-load: ProductoRead serializes `categoria`, and a lazy load under
        # AsyncSession raises MissingGreenlet during serialization.
        result = await self.session.execute(
            select(Producto).options(selectinload(Producto.categoria)).where(Producto.id == id)
        )
        return result.scalar_one_or_none()

    async def find_by_codigo(self, codigo: str) -> Producto | None:
        result = await self.session.execute(select(Producto).where(Producto.codigo == codigo))
        return result.scalar_one_or_none()

    async def find_low_stock(self) -> list[Producto]:
        result = await self.session.execute(select(Producto).where(low_stock_condition()))
        return list(result.scalars().all())
