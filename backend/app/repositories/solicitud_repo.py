"""Request storage and replay. Every write belongs to the caller's transaction."""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime
from decimal import Decimal
from zoneinfo import ZoneInfo

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.clock import DEFAULT_TIME_ZONE, day_bounds
from app.core.problems import not_found
from app.models.alerta_sistema import AlertaSistema
from app.models.lote import Lote
from app.models.producto import Producto
from app.models.solicitud import Solicitud, SolicitudLinea, SolicitudVersion
from app.models.usuario import Usuario


def _uuid(value: object) -> uuid.UUID | None:
    return uuid.UUID(str(value)) if value else None


def _date(value: str | date | None) -> date | None:
    if isinstance(value, str):
        return date.fromisoformat(value) if value else None
    return value


def _decimal(value: str | int | Decimal | None) -> Decimal | None:
    return Decimal(str(value)) if value is not None else None


def convertir_payload(payload: dict, alert: dict) -> tuple[dict, dict, list[dict]]:
    """Pure conversion: no stock reads, no application imports, no discarded lots.

    Missing presentation metadata stays NULL: legacy replay falls back to units,
    rather than guessing packaging from a lot that may have changed since creation.
    Only the cost supplied by an ingress is stored (replay accepts exactly one).
    """
    kind = {
        "INGRESO_PENDIENTE": "INGRESO",
        "DESPACHO_PENDIENTE": "DESPACHO",
        "AJUSTE_PENDIENTE": payload.get("tipo") or "AJUSTE",
    }[alert["tipo"]]
    batch = payload.get("tipo") == "INGRESO_LOTE"
    header = (payload.get("header") or {}) if batch else payload
    requester = _uuid(alert.get("id_usuario_solicitante") or payload.get("usuarioId"))
    if requester is None:
        raise ValueError(f"Solicitud {alert['id']} sin solicitante")
    request_id, version_id = uuid.uuid4(), uuid.uuid4()
    request = dict(
        id=request_id,
        tipo=kind,
        estado=alert.get("estado") or "PENDIENTE",
        id_usuario_solicitante=requester,
        id_usuario_resolutor=alert.get("id_usuario_resolutor"),
        fecha_resolucion=alert.get("fecha_resolucion"),
        motivo_resolucion=alert.get("motivo_resolucion"),
        id_proveedor=_uuid(header.get("proveedorId")) if kind == "INGRESO" else None,
        numero_factura=header.get("numeroFactura") if kind == "INGRESO" else None,
        fecha_documento=_date(header.get("fecha")) if kind == "INGRESO" else None,
        id_despacho=_uuid(payload.get("despachoId")),
        id_alerta=alert["id"],
        version_actual=1,
        version_origen=payload.get("version"),
        ingreso_lote=batch,
        id_carrito=payload.get("cartId"),
        destino=payload.get("destino"),
        observaciones=payload.get("observaciones"),
        producto_nombre=payload.get("productoNombre"),
        created_at=alert["created_at"],
        updated_at=alert["created_at"],
    )
    lines: list[dict] = []
    raw = (
        payload.get("items", [])
        if kind == "DESPACHO"
        else (payload.get("lineas", []) if batch else [payload])
    )
    total_units, total_cost = 0, Decimal(0)
    for group, item in enumerate(raw):
        pack = item.get("unidadesPorCaja") or 1
        units = (
            int(item.get("cantidadCajas", 0)) * pack if kind == "INGRESO" else int(item["cantidad"])
        )
        total_units += units
        entries = (
            (
                item.get("lotes")
                or [
                    {
                        "cantidad": units,
                        "costoUnitario": item.get("costoUnitario"),
                        "costoTotal": item.get("totalCosto"),
                        "cantidadPresentacion": item.get("cantidadSolicitada"),
                    }
                ]
            )
            if kind == "DESPACHO"
            else [item]
        )
        for entry in entries:
            quantity = int(entry["cantidad"]) if kind == "DESPACHO" else units
            unit_cost = _decimal(entry.get("costoUnitario"))
            cost = _decimal(entry.get("costoTotal")) if kind == "INGRESO" else None
            if kind == "DESPACHO":
                cost = _decimal(entry.get("costoTotal"))
                if cost is None:
                    cost = (unit_cost or Decimal(0)) * quantity
            elif kind != "INGRESO":
                cost = _decimal(item.get("totalCosto"))
            total_cost += cost if cost is not None else (unit_cost or Decimal(0)) * quantity
            lines.append(
                dict(
                    id=uuid.uuid4(),
                    id_version=version_id,
                    orden=len(lines),
                    grupo=group,
                    id_producto=_uuid(item.get("productoId")),
                    id_lote=_uuid(entry.get("loteId")),
                    cantidad=quantity,
                    unidad_presentacion=item.get("unit")
                    if kind == "DESPACHO"
                    else ("caja" if kind == "INGRESO" else "unidad"),
                    cantidad_presentacion=entry.get("cantidadPresentacion")
                    if kind == "DESPACHO"
                    else (item.get("cantidadCajas") if kind == "INGRESO" else units),
                    unidades_por_caja=entry.get("unidadesPorCaja") if kind == "DESPACHO" else pack,
                    costo_unitario=unit_cost,
                    costo_total=cost,
                    fecha_vencimiento=_date(item.get("fechaVencimiento")),
                    descripcion=item.get("descripcion")
                    if kind == "INGRESO"
                    else item.get("detalle"),
                    motivo=item.get("motivo"),
                    id_despacho_linea=_uuid(item.get("lineaId")),
                    producto_nombre=item.get("productoNombre"),
                    identificador_linea=item.get("lineId"),
                    cantidad_grupo=units,
                    cantidad_solicitada=item.get("cantidadSolicitada"),
                    manual=item.get("manual"),
                    permitir_vencido=item.get("permitirVencido"),
                    expira_en=item.get("expiresAt"),
                    costo_unitario_original=_decimal(entry.get("costoUnitario")),
                    costo_total_original=_decimal(
                        entry.get("costoTotal") if kind == "INGRESO" else cost
                    ),
                )
            )
    request["total_unidades"] = (
        payload.get("totalUnidades") if payload.get("totalUnidades") is not None else total_units
    )
    supplied_total = payload.get("totalCosto")
    request["total_costo"] = _decimal(supplied_total) if supplied_total is not None else total_cost
    request["total_costo_original"] = (
        _decimal(supplied_total) if supplied_total is not None else total_cost
    )
    version = dict(
        id=version_id,
        id_solicitud=request_id,
        numero=1,
        id_usuario=requester,
        comentario=None,
        created_at=alert["created_at"],
    )
    return request, version, lines


def dinero(value: Decimal | None, original: Decimal | None) -> str | None:
    exact = original if original is not None else value
    return str(exact) if exact is not None else None


def replay(s: Solicitud) -> dict:
    """Derive the existing execution DTO from the current relational version."""
    version = next(v for v in s.versiones if v.numero == s.version_actual)
    result: dict = {"tipo": s.tipo, "usuarioId": str(s.id_usuario_solicitante)}
    if s.version_origen is not None:
        result["version"] = s.version_origen
    if s.id_alerta:
        result["alertaId"] = str(s.id_alerta)
    if s.id_despacho:
        result["despachoId"] = str(s.id_despacho)
    if s.tipo == "DESPACHO":
        result.update(
            totalUnidades=s.total_unidades,
            totalCosto=dinero(s.total_costo, s.total_costo_original),
            items=[],
        )
        for key, header_value in (
            ("cartId", s.id_carrito),
            ("destino", s.destino),
            ("observaciones", s.observaciones),
            ("productoNombre", s.producto_nombre),
        ):
            if header_value is not None:
                result[key] = header_value
        groups: dict[int, dict] = {}
        for line in version.lineas:
            if line.grupo not in groups:
                item: dict = {
                    "productoId": str(line.id_producto),
                    "cantidad": line.cantidad_grupo,
                    "lotes": [],
                }
                for key, item_value in (
                    ("lineId", line.identificador_linea),
                    ("productoNombre", line.producto_nombre),
                    ("unit", line.unidad_presentacion),
                    ("cantidadSolicitada", line.cantidad_solicitada),
                    ("manual", line.manual),
                    ("permitirVencido", line.permitir_vencido),
                    ("expiresAt", line.expira_en),
                ):
                    if item_value is not None:
                        item[key] = item_value
                groups[line.grupo] = item
            lot = {
                "loteId": str(line.id_lote),
                "cantidad": line.cantidad,
                "costoUnitario": dinero(line.costo_unitario, line.costo_unitario_original),
            }
            for key, lot_value in (
                ("unidadesPorCaja", line.unidades_por_caja),
                ("cantidadPresentacion", line.cantidad_presentacion),
            ):
                if lot_value is not None:
                    lot[key] = lot_value
            if line.id_lote is not None:
                groups[line.grupo]["lotes"].append(lot)
            else:
                groups[line.grupo]["costoUnitario"] = dinero(
                    line.costo_unitario, line.costo_unitario_original
                )
                groups[line.grupo]["totalCosto"] = dinero(
                    line.costo_total, line.costo_total_original
                )
        result["items"] = list(groups.values())
    elif s.tipo == "INGRESO":
        header = {
            "proveedorId": str(s.id_proveedor) if s.id_proveedor else None,
            "numeroFactura": s.numero_factura,
        }
        lines = []
        for line in version.lineas:
            lines.append(
                {
                    "productoId": str(line.id_producto),
                    "cantidadCajas": line.cantidad_presentacion,
                    "unidadesPorCaja": line.unidades_por_caja,
                    "costoTotal": dinero(line.costo_total, line.costo_total_original),
                    "costoUnitario": dinero(line.costo_unitario, line.costo_unitario_original),
                    "fechaVencimiento": line.fecha_vencimiento.isoformat()
                    if line.fecha_vencimiento
                    else None,
                    "descripcion": line.descripcion,
                }
            )
            if line.producto_nombre is not None:
                lines[-1]["productoNombre"] = line.producto_nombre
        if s.ingreso_lote:
            header["fecha"] = s.fecha_documento.isoformat() if s.fecha_documento else None
            result.update(tipo="INGRESO_LOTE", header=header, lineas=lines)
        else:
            result.update(**header, **lines[0])
            if s.producto_nombre is not None:
                result["productoNombre"] = s.producto_nombre
    else:
        line = version.lineas[0]
        result.update(
            version=2,
            productoId=str(line.id_producto),
            productoNombre=line.producto_nombre,
            loteId=str(line.id_lote),
            cantidad=line.cantidad,
            motivo=line.motivo,
            costoUnitario=dinero(line.costo_unitario, line.costo_unitario_original),
            totalUnidades=s.total_unidades,
            totalCosto=dinero(s.total_costo, s.total_costo_original),
        )
        if s.tipo == "AJUSTE":
            result["detalle"] = line.descripcion
        else:
            result["lineaId"] = str(line.id_despacho_linea)
    return result


class SolicitudRepository:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def get(self, solicitud_id: uuid.UUID) -> Solicitud | None:
        return await self.session.scalar(
            select(Solicitud)
            .where(Solicitud.id == solicitud_id)
            .options(selectinload(Solicitud.versiones).selectinload(SolicitudVersion.lineas))
            .execution_options(populate_existing=True)
        )

    async def for_alert(self, alert_id: uuid.UUID) -> Solicitud:
        solicitud_id = await self.session.scalar(
            select(Solicitud.id).where(Solicitud.id_alerta == alert_id)
        )
        request = await self.get(solicitud_id) if solicitud_id else None
        if request is None:
            raise not_found("Solicitud")
        return request

    async def payload_for_alert(self, alert_id: uuid.UUID) -> dict:
        return replay(await self.for_alert(alert_id))

    async def create(
        self,
        *,
        tipo: str,
        severidad: str,
        detalle: str,
        payload: dict,
        id_usuario_solicitante: uuid.UUID,
        id_producto: uuid.UUID | None = None,
    ) -> AlertaSistema:
        now = datetime.now(UTC)
        alert = AlertaSistema(
            id=uuid.uuid4(),
            tipo=tipo,
            severidad=severidad,
            detalle=detalle,
            id_usuario_solicitante=id_usuario_solicitante,
            id_producto=None,
            leida=False,
            estado="PENDIENTE",
            fecha_evaluacion_dia=now.date(),
            created_at=now,
        )
        self.session.add(alert)
        await self.session.flush()
        request, version, lines = convertir_payload(
            payload,
            {
                "id": alert.id,
                "tipo": tipo,
                "id_usuario_solicitante": id_usuario_solicitante,
                "created_at": now,
            },
        )
        s = Solicitud(**request)
        self.session.add(s)
        await self.session.flush()
        self.session.add(SolicitudVersion(**version))
        await self.session.flush()
        self.session.add_all(SolicitudLinea(**line) for line in lines)
        alert.id_solicitud = s.id
        await self.session.flush()
        return alert

    async def link_dispatch(self, alert_id: uuid.UUID, despacho_id: uuid.UUID) -> None:
        await self.session.execute(
            update(Solicitud).where(Solicitud.id_alerta == alert_id).values(id_despacho=despacho_id)
        )

    async def claim_for_resolution(
        self, alert_id: uuid.UUID, estado: str, resolver_id: uuid.UUID | None, motivo: str | None
    ) -> bool:
        now = datetime.now(UTC)
        values = dict(
            estado=estado,
            id_usuario_resolutor=resolver_id,
            fecha_resolucion=now,
            motivo_resolucion=motivo,
        )
        claimed = await self.session.scalar(
            update(Solicitud)
            .where(
                Solicitud.id_alerta == alert_id,
                Solicitud.estado.in_(
                    ("PENDIENTE", "DEVUELTA") if estado == "VENCIDA" else ("PENDIENTE",)
                ),
            )
            .values(
                **values,
                updated_at=now,
                autoaprobada=(Solicitud.id_usuario_solicitante == resolver_id)
                if estado == "APROBADA" and resolver_id is not None
                else False,
            )
            .returning(Solicitud.id)
        )
        if claimed is None:
            return False
        await self.session.execute(
            update(AlertaSistema).where(AlertaSistema.id == alert_id).values(**values, leida=True)
        )
        return True

    async def return_for_correction(
        self, alert_id: uuid.UUID, user_id: uuid.UUID, comentario: str
    ) -> bool:
        now = datetime.now(UTC)
        request_id = await self.session.scalar(
            update(Solicitud)
            .where(Solicitud.id_alerta == alert_id, Solicitud.estado == "PENDIENTE")
            .values(estado="DEVUELTA", updated_at=now)
            .returning(Solicitud.id)
        )
        if request_id is None:
            return False
        # Negative numbers are line-less return events, never executable versions.
        # The request row serializes event allocation with return/correct/resolve.
        minimum = await self.session.scalar(
            select(func.min(SolicitudVersion.numero)).where(
                SolicitudVersion.id_solicitud == request_id
            )
        )
        self.session.add(
            SolicitudVersion(
                id_solicitud=request_id,
                numero=min(0, minimum or 0) - 1,
                id_usuario=user_id,
                comentario=comentario,
                created_at=now,
            )
        )
        await self.session.execute(
            update(AlertaSistema)
            .where(AlertaSistema.id == alert_id)
            .values(estado="DEVUELTA", leida=True, detalle=comentario)
        )
        return True

    async def claim_correction(self, s: Solicitud) -> bool:
        return (
            await self.session.scalar(
                update(Solicitud)
                .where(
                    Solicitud.id == s.id,
                    Solicitud.estado == "DEVUELTA",
                    Solicitud.version_actual == s.version_actual,
                )
                .values(estado="PENDIENTE", updated_at=datetime.now(UTC))
                .returning(Solicitud.id)
            )
            is not None
        )

    async def add_correction(self, s: Solicitud, payload: dict, comentario: str | None) -> int:
        """Caller has claimed the request and locked all referenced stock rows."""
        request, version, lines = convertir_payload(
            payload,
            {
                "id": s.id_alerta,
                "tipo": {"INGRESO": "INGRESO_PENDIENTE", "DESPACHO": "DESPACHO_PENDIENTE"}.get(
                    s.tipo, "AJUSTE_PENDIENTE"
                ),
                "id_usuario_solicitante": s.id_usuario_solicitante,
                "created_at": datetime.now(UTC),
            },
        )
        number = s.version_actual + 1
        for key in (
            "id_proveedor",
            "numero_factura",
            "fecha_documento",
            "version_origen",
            "ingreso_lote",
            "destino",
            "observaciones",
            "total_unidades",
            "total_costo",
            "total_costo_original",
        ):
            setattr(s, key, request[key])
        s.version_actual = number
        if s.tipo == "DEVOLUCION":
            s.id_despacho = request["id_despacho"]
        version.update(id_solicitud=s.id, numero=number, comentario=comentario)
        self.session.add(SolicitudVersion(**version))
        await self.session.flush()
        self.session.add_all(SolicitudLinea(**line) for line in lines)
        await self.session.execute(
            update(AlertaSistema)
            .where(AlertaSistema.id == s.id_alerta)
            .values(
                estado="PENDIENTE",
                leida=False,
                detalle=f"SOL-{s.numero}: versión {number} corregida",
            )
        )
        return number

    @staticmethod
    def return_comment(s: Solicitud) -> str | None:
        events = [v for v in s.versiones if v.numero < 0]
        return min(events, key=lambda v: v.numero).comentario if events else None

    async def page(
        self,
        *,
        owner: uuid.UUID | None,
        tipo: str | None,
        estado: str | None,
        solicitante: uuid.UUID | None,
        proveedor: uuid.UUID | None,
        producto: uuid.UUID | None,
        desde: date | None,
        hasta: date | None,
        page: int,
        limit: int,
        tz: ZoneInfo | None = None,
        numero_factura: str | None = None,
    ) -> tuple[list[Solicitud], int]:
        tz = tz or ZoneInfo(DEFAULT_TIME_ZONE)
        filters = []
        for column, value in (
            (Solicitud.id_usuario_solicitante, owner),
            (Solicitud.tipo, tipo),
            (Solicitud.estado, estado),
            (Solicitud.id_usuario_solicitante, solicitante),
            (Solicitud.id_proveedor, proveedor),
        ):
            if value is not None:
                filters.append(column == value)
        if numero_factura:
            filters.append(Solicitud.numero_factura.contains(numero_factura, autoescape=True))
        if producto:
            filters.append(
                select(SolicitudLinea.id)
                .join(SolicitudVersion, SolicitudVersion.id == SolicitudLinea.id_version)
                .where(
                    SolicitudVersion.id_solicitud == Solicitud.id,
                    SolicitudVersion.numero == Solicitud.version_actual,
                    SolicitudLinea.id_producto == producto,
                )
                .exists()
            )
        if desde:
            filters.append(Solicitud.created_at >= day_bounds(desde, tz)[0])
        if hasta:
            filters.append(Solicitud.created_at < day_bounds(hasta, tz)[1])
        total = await self.session.scalar(
            select(func.count()).select_from(Solicitud).where(*filters)
        )
        rows = (
            await self.session.scalars(
                select(Solicitud)
                .options(selectinload(Solicitud.versiones.and_(SolicitudVersion.numero < 0)))
                .where(*filters)
                .order_by(Solicitud.created_at.desc(), Solicitud.id.desc())
                .offset((page - 1) * limit)
                .limit(limit)
            )
        ).all()
        return list(rows), total or 0

    async def header(self, s: Solicitud) -> dict:
        user = await self.session.get(Usuario, s.id_usuario_solicitante)
        resolver = (
            await self.session.get(Usuario, s.id_usuario_resolutor)
            if s.id_usuario_resolutor
            else None
        )
        return {
            "id": str(s.id),
            "numero": s.numero,
            "referencia": f"SOL-{s.numero}",
            "tipo": s.tipo,
            "estado": s.estado,
            "comentarioDevolucion": self.return_comment(s),
            "autoaprobada": s.autoaprobada,
            "solicitanteId": str(s.id_usuario_solicitante),
            "solicitanteNombre": user.nombre if user else None,
            "resolutorId": str(s.id_usuario_resolutor) if s.id_usuario_resolutor else None,
            "resolutorNombre": resolver.nombre if resolver else None,
            "fechaResolucion": s.fecha_resolucion.isoformat() if s.fecha_resolucion else None,
            "motivoResolucion": s.motivo_resolucion,
            "proveedorId": str(s.id_proveedor) if s.id_proveedor else None,
            "numeroFactura": s.numero_factura,
            "fechaDocumento": s.fecha_documento.isoformat() if s.fecha_documento else None,
            "despachoId": str(s.id_despacho) if s.id_despacho else None,
            "alertaId": str(s.id_alerta) if s.id_alerta else None,
            "versionActual": s.version_actual,
            "totalUnidades": s.total_unidades,
            "totalCosto": dinero(s.total_costo, s.total_costo_original),
            "destino": s.destino,
            "observaciones": s.observaciones,
            "createdAt": s.created_at.isoformat(),
            "updatedAt": s.updated_at.isoformat(),
        }

    async def detail(self, s: Solicitud) -> dict:
        versions = []
        for version in s.versiones:
            lines = []
            for line in version.lineas:
                product = await self.session.get(Producto, line.id_producto)
                lot = await self.session.get(Lote, line.id_lote) if line.id_lote else None
                lines.append(
                    {
                        "id": str(line.id),
                        "orden": line.orden,
                        "grupo": line.grupo,
                        "productoId": str(line.id_producto),
                        "productoNombre": product.nombre if product else line.producto_nombre,
                        "loteId": str(line.id_lote) if line.id_lote else None,
                        "loteNombre": lot.numero_factura or str(lot.id) if lot else None,
                        "cantidad": line.cantidad,
                        "unidadPresentacion": line.unidad_presentacion,
                        "cantidadPresentacion": line.cantidad_presentacion,
                        "unidadesPorCaja": line.unidades_por_caja,
                        "costoUnitario": dinero(line.costo_unitario, line.costo_unitario_original),
                        "costoTotal": dinero(line.costo_total, line.costo_total_original),
                        "fechaVencimiento": line.fecha_vencimiento.isoformat()
                        if line.fecha_vencimiento
                        else None,
                        "descripcion": line.descripcion,
                        "motivo": line.motivo,
                        "despachoLineaId": str(line.id_despacho_linea)
                        if line.id_despacho_linea
                        else None,
                        "cantidadSolicitada": line.cantidad_solicitada,
                    }
                )
            author = await self.session.get(Usuario, version.id_usuario)
            versions.append(
                {
                    "id": str(version.id),
                    "numero": version.numero,
                    "usuarioId": str(version.id_usuario),
                    "usuarioNombre": author.nombre if author else None,
                    "evento": "DEVUELTA" if version.numero < 0 else "VERSION",
                    "comentario": version.comentario,
                    "createdAt": version.created_at.isoformat(),
                    "lineas": lines,
                }
            )
        return {**await self.header(s), "versiones": versions}
