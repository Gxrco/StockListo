from __future__ import annotations

import uuid
from datetime import date, datetime

from sqlalchemy import Select, and_, case, func, or_, select, update
from sqlalchemy.orm import selectinload
from sqlalchemy.orm.interfaces import LoaderOption
from sqlalchemy.sql.elements import ColumnElement

from app.models.alerta_sistema import AlertaSistema
from app.models.solicitud import Solicitud, SolicitudVersion
from app.repositories.base_repo import BaseRepository
from app.repositories.solicitud_repo import SolicitudRepository

auth_alert_types = ("INGRESO_PENDIENTE", "DESPACHO_PENDIENTE", "AJUSTE_PENDIENTE")


def request_list_load() -> LoaderOption:
    # Replay needs the current snapshot; old snapshots belong only in detail views.
    current_versions = (
        select(SolicitudVersion.id)
        .join(Solicitud, Solicitud.id == SolicitudVersion.id_solicitud)
        .where(SolicitudVersion.numero == Solicitud.version_actual)
    )
    return (
        selectinload(AlertaSistema.solicitud)
        .selectinload(
            Solicitud.versiones.and_(
                or_(SolicitudVersion.numero < 0, SolicitudVersion.id.in_(current_versions))
            )
        )
        .selectinload(SolicitudVersion.lineas)
    )


condition_alert_types = ("STOCK_MINIMO", "VENCIMIENTO")


class AlertaRepository(BaseRepository[AlertaSistema]):
    model = AlertaSistema
    auth_alert_types = auth_alert_types

    def _is_auth_type(self) -> ColumnElement[bool]:
        return AlertaSistema.tipo.in_(self.auth_alert_types)

    def _is_non_auth_type(self) -> ColumnElement[bool]:
        return AlertaSistema.tipo.notin_(self.auth_alert_types)

    def _list_query(
        self,
        status: str | None = None,
        tipo: str | None = None,
        archived: bool = False,
        severidad: str | None = None,
    ) -> Select[tuple[AlertaSistema]]:
        stmt = select(AlertaSistema).outerjoin(Solicitud, Solicitud.id_alerta == AlertaSistema.id)
        if archived:
            stmt = stmt.where(
                or_(
                    and_(self._is_auth_type(), Solicitud.estado != "PENDIENTE"),
                    and_(self._is_non_auth_type(), AlertaSistema.estado != "PENDIENTE"),
                )
            )
        else:
            stmt = stmt.where(
                or_(
                    and_(self._is_auth_type(), Solicitud.estado == "PENDIENTE"),
                    and_(self._is_non_auth_type(), AlertaSistema.estado == "PENDIENTE"),
                )
            )

        if status == "unread":
            stmt = stmt.where(AlertaSistema.leida.is_(False))
        if tipo:
            stmt = stmt.where(AlertaSistema.tipo == tipo)
        if severidad:
            stmt = stmt.where(AlertaSistema.severidad == severidad)
        return stmt

    async def list_paginated(
        self,
        status: str | None = None,
        tipo: str | None = None,
        archived: bool = False,
        cursor_id: uuid.UUID | None = None,
        limit: int = 50,
        cursor: tuple[datetime, uuid.UUID] | None = None,
        severidad: str | None = None,
    ) -> list[AlertaSistema]:
        stmt = self._list_query(status, tipo, archived, severidad).options(
            request_list_load(),
            selectinload(AlertaSistema.producto),
            selectinload(AlertaSistema.usuario_solicitante),
            selectinload(AlertaSistema.usuario_resolutor),
        )
        if cursor:
            stmt = stmt.where(
                or_(
                    AlertaSistema.created_at < cursor[0],
                    and_(AlertaSistema.created_at == cursor[0], AlertaSistema.id < cursor[1]),
                )
            )
        result = await self.session.scalars(
            stmt.order_by(AlertaSistema.created_at.desc(), AlertaSistema.id.desc()).limit(limit)
        )
        return list(result)

    async def count_filtered(
        self,
        status: str | None = None,
        tipo: str | None = None,
        archived: bool = False,
        severidad: str | None = None,
    ) -> int:
        matching = self._list_query(status, tipo, archived, severidad).subquery()
        return int(await self.session.scalar(select(func.count()).select_from(matching)) or 0)

    async def list_for_requester(
        self,
        usuario_id: uuid.UUID,
        limit: int = 50,
        cursor: tuple[datetime, uuid.UUID] | None = None,
    ) -> list[AlertaSistema]:
        stmt = (
            select(AlertaSistema)
            .join(Solicitud, Solicitud.id_alerta == AlertaSistema.id)
            .where(Solicitud.id_usuario_solicitante == usuario_id)
            .options(
                request_list_load(),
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
            .outerjoin(Solicitud, Solicitud.id_alerta == AlertaSistema.id)
            .where(
                AlertaSistema.leida.is_(False),
                or_(
                    and_(self._is_auth_type(), Solicitud.estado == "PENDIENTE"),
                    and_(self._is_non_auth_type(), AlertaSistema.estado == "PENDIENTE"),
                ),
            )
        )
        return int(result.scalar_one())

    @staticmethod
    def _read_values() -> dict:
        # Reading never resolves a stock or expiry alert: only the evaluations do, once the
        # condition clears. Notices (self-approvals) have no condition, so reading closes them.
        return {
            "leida": True,
            "estado": case(
                (AlertaSistema.tipo.in_(condition_alert_types), AlertaSistema.estado),
                else_="RESUELTA",
            ),
        }

    async def mark_read(self, alerta_id: uuid.UUID) -> None:
        await self.session.execute(
            update(AlertaSistema)
            .where(
                AlertaSistema.id == alerta_id,
                self._is_non_auth_type(),
            )
            .values(**self._read_values())
        )

    async def mark_all_read(self) -> None:
        await self.session.execute(
            update(AlertaSistema)
            .where(
                AlertaSistema.estado == "PENDIENTE",
                self._is_non_auth_type(),
            )
            .values(**self._read_values())
        )

    async def claim_for_resolution(
        self, alert_id: uuid.UUID, estado: str, resolver_id: uuid.UUID | None, motivo: str | None
    ) -> bool:
        return await SolicitudRepository(self.session).claim_for_resolution(
            alert_id, estado, resolver_id, motivo
        )

    async def create_self_approval_alert(
        self, request: Solicitud, approver_name: str, today: date
    ) -> AlertaSistema:
        # A system inbox entry, not another authorization request. NULL product
        # keeps separate approvals outside both daily product/lot dedup indexes.
        return await self.add(
            AlertaSistema(
                tipo="AUTOAPROBACION",
                severidad="WARNING",
                detalle=f"SOL-{request.numero} autoaprobada por {approver_name}",
                id_producto=None,
                id_solicitud=request.id,
                estado="PENDIENTE",
                leida=False,
                fecha_evaluacion_dia=today,
            )
        )

    async def list_expired_requests(self, before: datetime) -> list[AlertaSistema]:
        result = await self.session.execute(
            select(AlertaSistema)
            .join(Solicitud, Solicitud.id_alerta == AlertaSistema.id)
            .where(Solicitud.estado.in_(("PENDIENTE", "DEVUELTA")), Solicitud.created_at < before)
            .order_by(AlertaSistema.id)
        )
        return list(result.scalars().all())

    async def set_estado(self, alerta_id: uuid.UUID, estado: str) -> None:
        await self.session.execute(
            update(AlertaSistema)
            .where(AlertaSistema.id == alerta_id, self._is_non_auth_type())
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
                    # Unread again when it worsens or comes back after being resolved.
                    "leida": case(
                        (
                            or_(
                                AlertaSistema.estado != "PENDIENTE",
                                case(rank, value=AlertaSistema.severidad, else_=-1)
                                < rank[severidad],
                            ),
                            False,
                        ),
                        else_=AlertaSistema.leida,
                    ),
                    "estado": "PENDIENTE",
                },
            )
        )
        await self.session.execute(stmt)

    async def create_auth_alert(
        self,
        *,
        tipo: str,
        severidad: str,
        detalle: str,
        payload: dict,
        id_usuario_solicitante: uuid.UUID,
        id_producto: uuid.UUID | None = None,
    ) -> AlertaSistema:
        return await SolicitudRepository(self.session).create(
            tipo=tipo,
            severidad=severidad,
            detalle=detalle,
            payload=payload,
            id_usuario_solicitante=id_usuario_solicitante,
            id_producto=id_producto,
        )
