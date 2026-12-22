from __future__ import annotations

import re
import uuid

from sqlalchemy import BigInteger, and_, cast, func, or_, select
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


def next_code(prefijo: str, latest: list[str]) -> str:
    """The code after the highest one, keeping its zero padding; gaps are never reused."""
    numbers = [codigo[len(prefijo) :] for codigo in latest]
    if not numbers:
        return f"{prefijo}001"
    return f"{prefijo}{int(numbers[0]) + 1:0{max(map(len, numbers))}d}"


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
        """Match ignoring case and spaces: "inm 0067" is the same code as "INM0067"."""
        result = await self.session.execute(
            select(Producto)
            .where(
                func.upper(func.regexp_replace(Producto.codigo, r"\s", "", "g"))
                == re.sub(r"\s", "", codigo).upper()
            )
            .order_by((Producto.codigo == codigo).desc(), Producto.id)
            .limit(1)
        )
        return result.scalar_one_or_none()

    async def latest_codes(self, prefijo: str, limit: int = 5) -> list[tuple[str, str]]:
        """Highest-numbered (codigo, nombre) of a prefix, inactive products included."""
        numero = func.substr(Producto.codigo, len(prefijo) + 1)
        result = await self.session.execute(
            select(Producto.codigo, Producto.nombre)
            .where(
                func.upper(func.left(Producto.codigo, len(prefijo))) == prefijo.upper(),
                numero.op("~")("^[0-9]{1,15}$"),
            )
            .order_by(cast(numero, BigInteger).desc(), Producto.codigo)
            .limit(limit)
        )
        return [(codigo, nombre) for codigo, nombre in result.all()]

    async def find_similar(self, nombre: str, limit: int = 3) -> list[Producto]:
        """Products whose name contains something close to `nombre` (pg_trgm)."""
        parecido = func.word_similarity(nombre, Producto.nombre)
        result = await self.session.execute(
            select(Producto)
            .where(parecido >= 0.6)
            .order_by(
                parecido.desc(), func.similarity(nombre, Producto.nombre).desc(), Producto.nombre
            )
            .limit(limit)
        )
        return list(result.scalars().all())

    async def find_low_stock(self) -> list[Producto]:
        result = await self.session.execute(select(Producto).where(low_stock_condition()))
        return list(result.scalars().all())
