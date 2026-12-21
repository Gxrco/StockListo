"""Report queries and stable keyset pagination; calendar days follow the platform time zone."""

from __future__ import annotations

import base64
import json
import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import Date, Select, cast, func, literal, select, tuple_
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import DEFAULT_TIME_ZONE, business_today, day_bounds
from app.core.problems import validation_error
from app.models.alerta_sistema import AlertaSistema
from app.models.categoria import Categoria
from app.models.despacho import Despacho
from app.models.lote import Lote
from app.models.movimiento_kardex import MovimientoKardex as Movimiento
from app.models.producto import Producto
from app.models.solicitud import Solicitud
from app.repositories.producto_repo import low_stock_condition


def encode_cursor(value: str, row_id: str) -> str:
    return base64.urlsafe_b64encode(json.dumps([value, row_id]).encode()).decode()


def decode_cursor(cursor: str) -> tuple[str, uuid.UUID]:
    try:
        value, row_id = json.loads(base64.b64decode(cursor, altchars=b"-_", validate=True))
        if not isinstance(value, str) or not isinstance(row_id, str):
            raise ValueError
        return value, uuid.UUID(row_id)
    except (ValueError, TypeError, UnicodeError) as exc:
        raise validation_error("Cursor inválido.") from exc


class ReportRepository:
    def __init__(self, session: AsyncSession, tz: ZoneInfo | None = None):
        self.session = session
        self.tz = tz or ZoneInfo(DEFAULT_TIME_ZONE)

    def query(
        self,
        report: str,
        category: uuid.UUID | None = None,
        from_dt: datetime | None = None,
        to_dt: datetime | None = None,
        type_: str | None = None,
        within_days: int = 30,
    ) -> tuple:
        if report in ("stock", "valuation"):
            columns = [
                Producto.id,
                Producto.nombre,
                Producto.stock_actual.label("stockActual"),
                Producto.costo_promedio_ponderado.label("costoPromedio"),
                (Producto.stock_actual * Producto.costo_promedio_ponderado).label("valorTotal"),
            ]
            if report == "stock":
                columns.insert(1, Producto.codigo)
                columns.append(Categoria.nombre.label("categoria"))
            stmt: Select[*tuple[Any, ...]] = select(*columns).select_from(Producto)
            if report == "stock":
                stmt = stmt.outerjoin(Categoria, Producto.id_categoria == Categoria.id)
            if category:
                stmt = stmt.where(Producto.id_categoria == category)
            return stmt, Producto.nombre, Producto.id, False, "nombre"
        if report == "movements":
            stmt = select(
                Movimiento.id,
                Movimiento.tipo,
                Movimiento.id_producto.label("productoId"),
                Producto.nombre.label("productoNombre"),
                Movimiento.cantidad,
                Movimiento.costo_unitario.label("costoUnitario"),
                Movimiento.saldo_post_movimiento.label("saldo"),
                Movimiento.fecha_movimiento.label("fecha"),
            ).outerjoin(Producto, Movimiento.id_producto == Producto.id)
            if from_dt:
                stmt = stmt.where(Movimiento.fecha_movimiento >= from_dt)
            if to_dt:
                stmt = stmt.where(Movimiento.fecha_movimiento <= to_dt)
            if type_:
                stmt = stmt.where(Movimiento.tipo == type_)
            return stmt, Movimiento.fecha_movimiento, Movimiento.id, True, "fecha"
        stmt = (
            select(
                Lote.id.label("loteId"),
                Lote.id_producto.label("productoId"),
                Producto.nombre.label("productoNombre"),
                Lote.cantidad_actual.label("cantidadActual"),
                Lote.fecha_vencimiento.label("fechaVencimiento"),
            )
            .join(Producto, Lote.id_producto == Producto.id)
            .where(
                Lote.fecha_vencimiento.is_not(None),
                Lote.fecha_vencimiento <= business_today(self.tz) + timedelta(days=within_days),
                Lote.cantidad_actual > 0,
            )
        )
        return stmt, Lote.fecha_vencimiento, Lote.id, False, "fechaVencimiento"

    async def page(
        self, report: str, limit: int | None, cursor: str | None = None, **filters: Any
    ) -> tuple[list[dict], str | None]:
        stmt, key, row_id, descending, field = self.query(report, **filters)
        if cursor:
            value, last_id = decode_cursor(cursor)
            try:
                parsed = (
                    datetime.fromisoformat(value)
                    if report == "movements"
                    else date.fromisoformat(value)
                    if report == "expiry"
                    else value
                )
            except ValueError as exc:
                raise validation_error("Cursor inválido.") from exc
            position = tuple_(key, row_id)
            stmt = stmt.where(
                position < tuple_(literal(parsed), literal(last_id))
                if descending
                else position > tuple_(literal(parsed), literal(last_id))
            )
        stmt = stmt.order_by(
            key.desc() if descending else key.asc(), row_id.desc() if descending else row_id.asc()
        )
        if limit is not None:
            stmt = stmt.limit(limit + 1)
        rows = [dict(row) for row in (await self.session.execute(stmt)).mappings()]
        next_cursor = None
        if limit is not None and len(rows) > limit:
            rows = rows[:limit]
            last = rows[-1]
            next_cursor = encode_cursor(str(last[field]), str(last.get("id", last.get("loteId"))))
        return rows, next_cursor

    async def totals(self, report: str, **filters: Any) -> tuple[int, Decimal | None]:
        # Aggregate the same filtered query before any cursor predicate or LIMIT.
        stmt, *_ = self.query(report, **filters)
        matching = stmt.subquery()
        columns = [func.count().label("total")]
        if report == "valuation":
            columns.append(func.coalesce(func.sum(matching.c.valorTotal), 0).label("value"))
        result = (await self.session.execute(select(*columns).select_from(matching))).one()
        return int(result.total), result.value if report == "valuation" else None

    async def dashboard(self) -> dict:
        now = datetime.now(UTC)
        today = business_today(self.tz)
        start_day = today - timedelta(days=29)
        start = day_bounds(start_day, self.tz)[0]
        month_start = day_bounds(today.replace(day=1), self.tz)[0]
        # Scalar subqueries keep every KPI in a single round trip, without join fanout.
        despachos = (
            select(func.count())
            .select_from(Despacho)
            .where(
                Despacho.estado == "EJECUTADO",
                Despacho.fecha_ejecucion >= month_start,
            )
            .scalar_subquery()
        )
        unread = (
            select(func.count())
            .select_from(AlertaSistema)
            .where(AlertaSistema.leida.is_(False), AlertaSistema.estado == "PENDIENTE")
            .scalar_subquery()
        )
        result = (
            await self.session.execute(
                select(
                    func.count().filter(Producto.activo.is_(True)).label("productos"),
                    func.coalesce(
                        func.sum(Producto.stock_actual * Producto.costo_promedio_ponderado), 0
                    ).label("valor"),
                    func.count()
                    .filter(
                        Producto.activo.is_(True), Producto.stock_actual <= Producto.stock_minimo
                    )
                    .label("bajo"),
                    despachos.label("despachos"),
                    unread.label("alertas"),
                ).select_from(Producto)
            )
        ).one()
        # Group instants by their platform calendar day, independent of the DB session.
        day = cast(func.timezone(self.tz.key, Movimiento.fecha_movimiento), Date)
        chart_rows = (
            await self.session.execute(
                select(
                    day.label("dia"),
                    Movimiento.tipo,
                    func.sum(func.abs(Movimiento.cantidad)).label("total"),
                )
                .where(
                    Movimiento.fecha_movimiento >= start,
                    Movimiento.fecha_movimiento <= now,
                    Movimiento.tipo.in_(["INGRESO", "DESPACHO"]),
                )
                .group_by(day, Movimiento.tipo)
            )
        ).all()
        chart = {
            (start_day + timedelta(days=i)).isoformat(): {
                "fecha": (start_day + timedelta(days=i)).isoformat(),
                "ingresos": 0,
                "despachos": 0,
            }
            for i in range(30)
        }
        for row in chart_rows:
            chart[row.dia.isoformat()]["ingresos" if row.tipo == "INGRESO" else "despachos"] = int(
                row.total
            )
        return {
            "totalProductos": result.productos,
            "totalValorInventario": str(result.valor),
            "despachosMes": result.despachos,
            "alertasNoLeidas": result.alertas,
            "productosStockBajo": result.bajo,
            "chartData": list(chart.values()),
        }

    async def my_dashboard(self, user_id: uuid.UUID, role: str, within_days: int) -> dict:
        """Business calendar week; request history is scoped to its requester."""
        today_date = business_today(self.tz)
        today, tomorrow = day_bounds(today_date, self.tz)
        week_date = today_date - timedelta(days=today_date.weekday())
        week_start = day_bounds(week_date, self.tz)[0]
        week_end = day_bounds(week_date + timedelta(days=7), self.tz)[0]
        low = await self.session.execute(
            select(
                Producto.id,
                Producto.codigo,
                Producto.nombre,
                Producto.stock_actual.label("stockActual"),
                Producto.stock_minimo.label("stockMinimo"),
            )
            .where(low_stock_condition())
            .order_by(Producto.nombre, Producto.id)
        )
        expiry = await self.session.execute(
            select(
                Lote.id.label("loteId"),
                Producto.id.label("productoId"),
                Producto.nombre.label("productoNombre"),
                Lote.cantidad_actual.label("cantidadActual"),
                Lote.fecha_vencimiento.label("fechaVencimiento"),
            )
            .join(Producto, Lote.id_producto == Producto.id)
            .where(
                Producto.activo.is_(True),
                Lote.activo.is_(True),
                Lote.cantidad_actual > 0,
                Lote.fecha_vencimiento <= today_date + timedelta(days=within_days),
            )
            .order_by(Lote.fecha_vencimiento, Lote.id)
        )
        data = {
            "productosStockBajo": [dict(row) for row in low.mappings()],
            "lotesPorVencer": [dict(row) for row in expiry.mappings()],
            "diasAnticipacionVencimiento": within_days,
        }
        if role == "VIEWER":
            return data
        data["movimientosHoy"] = await self.session.scalar(
            select(func.count())
            .select_from(Movimiento)
            .where(
                Movimiento.fecha_movimiento >= today,
                Movimiento.fecha_movimiento < tomorrow,
            )
        )
        own_requests = (Solicitud.id_usuario_solicitante == user_id,)
        counts = await self.session.execute(
            select(Solicitud.estado, func.count().label("total"))
            .where(
                *own_requests,
                Solicitud.created_at >= week_start,
                Solicitud.created_at < week_end,
            )
            .group_by(Solicitud.estado)
        )
        data["solicitudesSemana"] = {row.estado: row.total for row in counts}
        latest = await self.session.execute(
            select(
                AlertaSistema.id,
                AlertaSistema.tipo,
                Solicitud.estado,
                AlertaSistema.detalle,
                Solicitud.created_at.label("fecha"),
            )
            .select_from(Solicitud)
            .join(AlertaSistema, Solicitud.id_alerta == AlertaSistema.id)
            .where(*own_requests)
            .order_by(Solicitud.created_at.desc(), AlertaSistema.id.desc())
            .limit(5)
        )
        data["ultimasSolicitudes"] = [dict(row) for row in latest.mappings()]
        return data
