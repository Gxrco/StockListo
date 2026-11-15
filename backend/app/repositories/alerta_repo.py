from __future__ import annotations

import uuid
from datetime import date, datetime

from sqlalchemy import and_, case, func, or_, select, update
from sqlalchemy.orm import selectinload
from sqlalchemy.sql.elements import ColumnElement

from app.models.alerta_sistema import AlertaSistema
from app.models.producto import Producto
from app.repositories.base_repo import BaseRepository

auth_alert_types = ("INGRESO_PENDIENTE", "DESPACHO_PENDIENTE", "AJUSTE_PENDIENTE")


class AlertaRepository(BaseRepository[AlertaSistema]):
    model = AlertaSistema
    auth_alert_types = auth_alert_types

    def _is_auth_type(self) -> ColumnElement[bool]:
        return AlertaSistema.tipo.in_(self.auth_alert_types)

    def _is_non_auth_type(self) -> ColumnElement[bool]:
        return AlertaSistema.tipo.notin_(self.auth_alert_types)

    async def list_paginated(
        self,
        status: str | None = None,
        tipo: str | None = None,
        archived: bool = False,
        cursor_id: uuid.UUID | None = None,
        limit: int = 50,
    ) -> list[AlertaSistema]:
        stmt = (
            select(AlertaSistema)
            .outerjoin(Producto, AlertaSistema.id_producto == Producto.id)
            .options(
                selectinload(AlertaSistema.producto),
                selectinload(AlertaSistema.usuario_solicitante),
                selectinload(AlertaSistema.usuario_resolutor),
            )
        )
        if archived:
            stmt = stmt.where(
                or_(
                    and_(self._is_auth_type(), AlertaSistema.estado != "PENDIENTE"),
                    and_(
                        self._is_non_auth_type(),
                        or_(
                            AlertaSistema.leida.is_(True),
                            AlertaSistema.estado != "PENDIENTE",
                        ),
                    ),
                )
            )
        else:
            stmt = stmt.where(
                or_(
                    and_(self._is_auth_type(), AlertaSistema.estado == "PENDIENTE"),
                    and_(
                        self._is_non_auth_type(),
                        AlertaSistema.estado == "PENDIENTE",
                        AlertaSistema.leida.is_(False),
                    ),
                )
            )

        if status == "unread":
            stmt = stmt.where(AlertaSistema.leida.is_(False))
        if tipo:
            stmt = stmt.where(AlertaSistema.tipo == tipo)
        stmt = stmt.order_by(AlertaSistema.created_at.desc()).limit(limit)
        result = await self.session.execute(stmt)
        return list(result.scalars().all())

    async def list_for_requester(
        self,
        usuario_id: uuid.UUID,
        limit: int = 50,
        cursor: tuple[datetime, uuid.UUID] | None = None,
    ) -> list[AlertaSistema]:
        stmt = (
            select(AlertaSistema)
            .where(
                AlertaSistema.id_usuario_solicitante == usuario_id,
                self._is_auth_type(),
            )
            .options(
                selectinload(AlertaSistema.producto),
                selectinload(AlertaSistema.usuario_solicitante),
                selectinload(AlertaSistema.usuario_resolutor),
            )
        )
        if cursor:
            stmt = stmt.where(
                or_(
                    AlertaSistema.created_at < cursor[0],
                    and_(AlertaSistema.created_at == cursor[0], AlertaSistema.id < cursor[1]),
                )
            )
        result = await self.session.execute(
            stmt.order_by(AlertaSistema.created_at.desc(), AlertaSistema.id.desc()).limit(limit)
        )
        return list(result.scalars().all())

    async def count_unread(self) -> int:
        result = await self.session.execute(
            select(func.count())
            .select_from(AlertaSistema)
            .where(
                AlertaSistema.leida.is_(False),
                AlertaSistema.estado == "PENDIENTE",
            )
        )
        return int(result.scalar_one())

    async def mark_read(self, alerta_id: uuid.UUID) -> None:
        await self.session.execute(
            update(AlertaSistema)
            .where(
                AlertaSistema.id == alerta_id,
                self._is_non_auth_type(),
            )
            .values(leida=True, estado="RESUELTA")
        )

    async def mark_all_read(self) -> None:
        await self.session.execute(
            update(AlertaSistema)
            .where(
                AlertaSistema.estado == "PENDIENTE",
                self._is_non_auth_type(),
            )
            .values(leida=True, estado="RESUELTA")
        )

    async def claim_for_resolution(
        self, alert_id: uuid.UUID, estado: str, resolver_id: uuid.UUID | None, motivo: str | None
    ) -> bool:
        result = await self.session.execute(
            update(AlertaSistema)
            .where(AlertaSistema.id == alert_id, AlertaSistema.estado == "PENDIENTE")
            .values(
                estado=estado,
                id_usuario_resolutor=resolver_id,
                fecha_resolucion=func.now(),
                motivo_resolucion=motivo,
                leida=True,
            )
            .returning(AlertaSistema.id)
        )
        return result.scalar_one_or_none() is not None

    async def list_expired_requests(self, before: datetime) -> list[AlertaSistema]:
        result = await self.session.execute(
            select(AlertaSistema)
            .where(
                self._is_auth_type(),
                AlertaSistema.estado == "PENDIENTE",
                AlertaSistema.created_at < before,
            )
            .order_by(AlertaSistema.id)
        )
        return list(result.scalars().all())

    async def set_estado(self, alerta_id: uuid.UUID, estado: str) -> None:
        await self.session.execute(
            update(AlertaSistema)
            .where(AlertaSistema.id == alerta_id)
            .values(estado=estado, leida=True)
        )

    async def resolve_stale_stock_alerts(self, low_product_ids: set[uuid.UUID]) -> None:
        stmt = update(AlertaSistema).where(
            AlertaSistema.tipo == "STOCK_MINIMO",
            AlertaSistema.estado == "PENDIENTE",
        )
        if low_product_ids:
            stmt = stmt.where(AlertaSistema.id_producto.notin_(low_product_ids))
        await self.session.execute(stmt.values(estado="RESUELTA", leida=True))

    async def resolve_stale_expiry_alerts(self, lot_ids: set[uuid.UUID]) -> None:
        stmt = update(AlertaSistema).where(
            AlertaSistema.tipo == "VENCIMIENTO",
            AlertaSistema.estado == "PENDIENTE",
        )
        if lot_ids:
            stmt = stmt.where(
                or_(AlertaSistema.id_lote.is_(None), AlertaSistema.id_lote.notin_(lot_ids))
            )
        await self.session.execute(stmt.values(estado="RESUELTA", leida=True))

    async def upsert_for_day(
        self,
        producto_id: uuid.UUID,
        tipo: str,
        severidad: str,
        detalle: str,
        dia: date,
        lote_id: uuid.UUID | None = None,
    ) -> None:
        import uuid as _uuid

        from sqlalchemy.dialects.postgresql import insert as pg_insert

        if (tipo == "VENCIMIENTO") != (lote_id is not None):
            raise ValueError("VENCIMIENTO requiere un lote; otras alertas no lo admiten")
        # Scope rollover to the lot, so evaluating one lot cannot close its siblings.
        await self.session.execute(
            update(AlertaSistema)
            .where(
                AlertaSistema.id_producto == producto_id,
                AlertaSistema.tipo == tipo,
                AlertaSistema.id_lote == lote_id,
                AlertaSistema.fecha_evaluacion_dia < dia,
                AlertaSistema.estado == "PENDIENTE",
            )
            .values(estado="RESUELTA", leida=True)
        )
        rank = {"INFO": 0, "WARNING": 1, "CRITICAL": 2}
        stmt = (
            pg_insert(AlertaSistema)
            .values(
                id=_uuid.uuid4(),
                id_producto=producto_id,
                id_lote=lote_id,
                tipo=tipo,
                severidad=severidad,
                detalle=detalle,
                leida=False,
                estado="PENDIENTE",
                fecha_evaluacion_dia=dia,
            )
            .on_conflict_do_update(
                index_elements=(
                    ["id_producto", "tipo", "fecha_evaluacion_dia", "id_lote"]
                    if lote_id is not None
                    else ["id_producto", "tipo", "fecha_evaluacion_dia"]
                ),
                index_where=(
                    AlertaSistema.id_lote.is_not(None)
                    if lote_id is not None
                    else AlertaSistema.id_lote.is_(None)
                ),
                set_={
                    "severidad": severidad,
                    "detalle": detalle,
                    "leida": False,
                    "estado": "PENDIENTE",
                },
                where=or_(
                    and_(AlertaSistema.estado == "PENDIENTE", AlertaSistema.leida.is_(False)),
                    case(rank, value=AlertaSistema.severidad, else_=-1) < rank[severidad],
                ),
            )
        )
        await self.session.execute(stmt)

    async def create_auth_alert(
        self,
        *,
        tipo: str,
        severidad: str,
        detalle: str,
        payload_json: str,
        id_usuario_solicitante: uuid.UUID,
        id_producto: uuid.UUID | None = None,
    ) -> AlertaSistema:
        from datetime import date as _date

        alert_product_id = None if tipo in self.auth_alert_types else id_producto
        alerta = AlertaSistema(
            id_producto=alert_product_id,
            id_usuario_solicitante=id_usuario_solicitante,
            tipo=tipo,
            severidad=severidad,
            detalle=detalle,
            leida=False,
            estado="PENDIENTE",
            payload_json=payload_json,
            fecha_evaluacion_dia=_date.today(),
        )
        self.session.add(alerta)
        await self.session.flush()
        return alerta
