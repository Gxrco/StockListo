"""Dispatch persistence and scoped reads. No commits: callers own the transaction."""

from __future__ import annotations

import uuid
from datetime import date
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import DEFAULT_TIME_ZONE, day_bounds
from app.models.despacho import Despacho, DespachoLinea
from app.models.lote import Lote
from app.models.producto import Producto
from app.models.solicitud import Solicitud
from app.models.usuario import Usuario


class DespachoRepository:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def add(self, despacho: Despacho, items: list[dict]) -> Despacho:
        self.session.add(despacho)
        await self.session.flush()
        for item in items:
            for lot in item["lotes"]:
                # Version-less snapshots did not preserve presentation quantities.
                presentation = (
                    item.get("unit", "unidad") if "cantidadPresentacion" in lot else "unidad"
                )
                self.session.add(
                    DespachoLinea(
                        id_despacho=despacho.id,
                        id_producto=uuid.UUID(item["productoId"]),
                        id_lote=uuid.UUID(lot["loteId"]),
                        cantidad=lot["cantidad"],
                        unidad_presentacion=presentation,
                        cantidad_presentacion=lot.get("cantidadPresentacion", lot["cantidad"]),
                        costo_unitario=lot["costoUnitario"],
                    )
                )
        await self.session.flush()
        return despacho

    async def for_payload(self, payload: dict) -> Despacho | None:
        # Every migrated request has a durable association, including version-less
        # snapshots. Never identify requests by comparing serialized operation data.
        alert_id = payload.get("alertaId")
        despacho_id = payload.get("despachoId")
        if alert_id:
            despacho_id = (
                await self.session.scalar(
                    select(Solicitud.id_despacho).where(
                        Solicitud.id_alerta == uuid.UUID(str(alert_id))
                    )
                )
                or despacho_id
            )
        elif despacho_id:
            alert_id = await self.session.scalar(
                select(Solicitud.id_alerta).where(
                    Solicitud.id_despacho == uuid.UUID(str(despacho_id)),
                    Solicitud.tipo == "DESPACHO",
                )
            )
        if alert_id:
            payload["alertaId"] = str(alert_id)
        if despacho_id:
            condition = Despacho.id == uuid.UUID(str(despacho_id))
        elif alert_id:
            condition = Despacho.id_alerta == uuid.UUID(str(alert_id))
        else:
            return None
        return await self.session.scalar(select(Despacho).where(condition).with_for_update())

    async def line_for_update(self, linea_id: uuid.UUID) -> DespachoLinea | None:
        # FOR NO KEY UPDATE protects return counts without blocking FK key-share locks.
        return await self.session.scalar(
            select(DespachoLinea)
            .where(DespachoLinea.id == linea_id)
            .with_for_update(key_share=True)
            .execution_options(populate_existing=True)
        )

    async def get(self, despacho_id: uuid.UUID) -> Despacho | None:
        return await self.session.get(Despacho, despacho_id)

    async def page(
        self,
        *,
        owner: uuid.UUID | None,
        estado: str | None,
        desde: date | None,
        hasta: date | None,
        page: int,
        limit: int,
        tz: ZoneInfo | None = None,
    ) -> tuple[list[dict], int]:
        tz = tz or ZoneInfo(DEFAULT_TIME_ZONE)
        filters = []
        if owner is not None:
            filters.append(Despacho.id_usuario == owner)
        if estado:
            filters.append(Despacho.estado == estado)
        if desde:
            filters.append(Despacho.created_at >= day_bounds(desde, tz)[0])
        if hasta:
            filters.append(Despacho.created_at < day_bounds(hasta, tz)[1])
        total = await self.session.scalar(
            select(func.count()).select_from(Despacho).where(*filters)
        )
        rows = (
            await self.session.scalars(
                select(Despacho)
                .where(*filters)
                .order_by(Despacho.created_at.desc(), Despacho.id.desc())
                .offset((page - 1) * limit)
                .limit(limit)
            )
        ).all()
        return [await self.header(row) for row in rows], total or 0

    async def header(self, row: Despacho) -> dict:
        requester = await self.session.get(Usuario, row.id_usuario)
        approver = (
            await self.session.get(Usuario, row.id_usuario_autoriza)
            if row.id_usuario_autoriza
            else None
        )
        request = await self.session.scalar(
            select(Solicitud).where(
                Solicitud.id_despacho == row.id, Solicitud.tipo == "DESPACHO"
            )
        )
        return {
            "id": str(row.id),
            "numero": row.numero,
            "estado": row.estado,
            "autoaprobada": bool(request and request.autoaprobada),
            "solicitudId": str(request.id) if request else None,
            "solicitudReferencia": f"SOL-{request.numero}" if request else None,
            "usuarioId": str(row.id_usuario),
            "solicitante": requester.nombre if requester else None,
            "usuarioAutorizaId": str(row.id_usuario_autoriza) if row.id_usuario_autoriza else None,
            "autorizo": approver.nombre if approver else None,
            "destino": row.destino,
            "observaciones": row.observaciones,
            "totalUnidades": row.total_unidades,
            "totalCosto": str(row.total_costo),
            "alertaId": str(row.id_alerta) if row.id_alerta else None,
            "createdAt": row.created_at.isoformat(),
            "fechaEjecucion": row.fecha_ejecucion.isoformat() if row.fecha_ejecucion else None,
        }

    async def detail(self, row: Despacho) -> dict:
        lines = (
            await self.session.execute(
                select(DespachoLinea, Producto.nombre, Lote)
                .join(Producto, Producto.id == DespachoLinea.id_producto)
                .join(Lote, Lote.id == DespachoLinea.id_lote)
                .where(DespachoLinea.id_despacho == row.id)
                .order_by(Producto.nombre, DespachoLinea.id)
            )
        ).all()
        return {
            **await self.header(row),
            "lineas": [
                {
                    "id": str(line.id),
                    "productoId": str(line.id_producto),
                    "productoNombre": name,
                    "loteId": str(line.id_lote),
                    "numeroFactura": lot.numero_factura,
                    "fechaVencimiento": lot.fecha_vencimiento.isoformat()
                    if lot.fecha_vencimiento
                    else None,
                    "fechaIngreso": lot.fecha_ingreso.isoformat(),
                    "cantidad": line.cantidad,
                    "cantidadDevuelta": line.cantidad_devuelta,
                    "cantidadRetornable": line.cantidad - line.cantidad_devuelta,
                    "unidadPresentacion": line.unidad_presentacion,
                    "cantidadPresentacion": line.cantidad_presentacion,
                    "costoUnitario": str(line.costo_unitario),
                }
                for line, name, lot in lines
            ],
        }
