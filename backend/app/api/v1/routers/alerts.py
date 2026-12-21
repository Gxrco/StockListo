from __future__ import annotations

import uuid
from datetime import UTC, datetime
from decimal import Decimal
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from pydantic import Field

from app.core.clock import business_today, business_tz
from app.core.policy import load_policy
from app.core.problems import conflict, forbidden, not_found, validation_error
from app.core.security import CurrentUser, get_current_user, require_role
from app.db.uow import AsyncUnitOfWork
from app.models.alerta_sistema import AlertaSistema
from app.repositories.alerta_repo import auth_alert_types
from app.repositories.report_repo import decode_cursor, encode_cursor
from app.repositories.solicitud_repo import dinero, replay
from app.schemas.common import CamelModel

router = APIRouter()
AdminOnly = Annotated[CurrentUser, Depends(require_role("ADMIN"))]


class RejectBody(CamelModel):
    motivo: str | None = Field(default=None, max_length=500)


class ReturnBody(CamelModel):
    comentario: str = Field(min_length=1, max_length=500)


def _payload_product_names(payload: dict) -> list[str]:
    """Distinct product names of a request, in line order."""
    items = payload.get("items", payload.get("lineas"))
    names: dict[str, str] = {}
    if isinstance(items, list):
        for item in items:
            if not isinstance(item, dict):
                continue
            nombre = item.get("productoNombre")
            if isinstance(nombre, str):
                names.setdefault(str(item.get("productoId") or nombre), nombre)
    if not names and isinstance(payload.get("productoNombre"), str):
        return [payload["productoNombre"]]
    return list(names.values())


def _payload_product_name(a: AlertaSistema, payload: dict) -> str | None:
    if a.producto:
        return a.producto.nombre
    names = _payload_product_names(payload)
    return ", ".join(names) if names else None


async def _serialize_alert(uow: AsyncUnitOfWork, a: AlertaSistema) -> dict:
    is_auth = a.tipo in auth_alert_types
    request = a.solicitud if is_auth else None
    if is_auth and request is None:
        raise not_found("Solicitud")
    source = request if request else a
    payload = replay(request) if request else {}
    requester = (
        await uow.usuarios.find_by_id(request.id_usuario_solicitante)
        if request
        else a.usuario_solicitante
    )
    resolver = a.usuario_resolutor
    if request:
        resolver = (
            await uow.usuarios.find_by_id(request.id_usuario_resolutor)
            if request.id_usuario_resolutor
            else None
        )
    is_archived = source.estado != "PENDIENTE"
    return {
        "id": str(a.id),
        "tipo": a.tipo,
        "severidad": a.severidad,
        "estado": source.estado,
        "solicitudId": str(request.id) if request else None,
        "comentarioDevolucion": uow.solicitudes.return_comment(request) if request else None,
        "autoaprobada": bool(a.solicitud and a.solicitud.autoaprobada),
        "detalle": a.detalle,
        "leida": a.leida,
        "productoId": str(a.id_producto) if a.id_producto else None,
        "productoNombre": _payload_product_name(a, payload),
        "solicitudReferencia": f"SOL-{request.numero}" if request else None,
        "productosCount": len(_payload_product_names(payload)) if request else None,
        "totalUnidades": request.total_unidades if request else None,
        "solicitanteNombre": requester.nombre if requester else None,
        "resolutorId": str(source.id_usuario_resolutor) if source.id_usuario_resolutor else None,
        "resolutorNombre": resolver.nombre if resolver else None,
        "fechaResolucion": source.fecha_resolucion.isoformat() if source.fecha_resolucion else None,
        "motivoResolucion": source.motivo_resolucion,
        "requiereAccion": is_auth and source.estado == "PENDIENTE",
        "archivada": is_archived,
        "fechaEvaluacion": a.fecha_evaluacion_dia.isoformat(),
        "createdAt": a.created_at.isoformat(),
    }


def _alert_position(cursor: str | None) -> tuple[datetime, uuid.UUID] | None:
    if cursor is None:
        return None
    try:
        # Accept previously issued /mine tokens while emitting base64 from now on.
        if "|" in cursor:
            timestamp, row_id = cursor.rsplit("|", 1)
            alert_id = uuid.UUID(row_id)
        else:
            timestamp, alert_id = decode_cursor(cursor)
        created_at = datetime.fromisoformat(timestamp)
        if created_at.tzinfo is None:
            raise ValueError
        return created_at, alert_id
    except ValueError:
        raise validation_error("Cursor de solicitudes inválido.") from None


@router.get("")
async def list_alerts(
    _: AdminOnly,
    status: str | None = None,
    type_: str | None = Query(default=None, alias="type"),
    tipo: str | None = None,
    archived: bool = False,
    limit: int = Query(default=50, ge=1, le=200),
    cursor: str | None = None,
    severidad: str | None = None,
) -> dict:
    position = _alert_position(cursor)
    async with AsyncUnitOfWork() as uow:
        alerts = await uow.alertas.list_paginated(
            status=status,
            tipo=tipo or type_,
            archived=archived,
            limit=limit + 1,
            cursor=position,
            severidad=severidad,
        )
        page = alerts[:limit]
        next_cursor = (
            encode_cursor(page[-1].created_at.isoformat(), str(page[-1].id))
            if len(alerts) > limit
            else None
        )
        total = await uow.alertas.count_filtered(status, tipo or type_, archived, severidad)
        unread = await uow.alertas.count_unread()
        return {
            "data": [await _serialize_alert(uow, a) for a in page],
            "meta": {"unreadCount": unread, "nextCursor": next_cursor, "total": total},
        }


async def _request_totals(uow: AsyncUnitOfWork, a: AlertaSistema) -> dict:
    request = a.solicitud
    if request is None:
        raise not_found("Solicitud")
    return {
        "totalUnidades": request.total_unidades,
        "totalCosto": dinero(request.total_costo, request.total_costo_original),
    }


@router.get("/mine")
async def list_my_alerts(
    current_user: Annotated[CurrentUser, Depends(get_current_user)],
    limit: int = Query(default=50, ge=1, le=200),
    cursor: str | None = None,
) -> dict:
    position = _alert_position(cursor)
    async with AsyncUnitOfWork() as uow:
        rows = await uow.alertas.list_for_requester(uuid.UUID(current_user.id), limit + 1, position)
        page = rows[:limit]
        next_cursor = None
        if len(rows) > limit:
            last = page[-1]
            next_cursor = encode_cursor(last.created_at.isoformat(), str(last.id))
        return {
            "data": [
                {**await _serialize_alert(uow, a), **await _request_totals(uow, a)} for a in page
            ],
            "meta": {"limit": limit, "nextCursor": next_cursor},
        }


async def _request_detail(uow: AsyncUnitOfWork, alerta: AlertaSistema) -> dict:
    request = await uow.solicitudes.for_alert(alerta.id)
    payload = replay(request)
    dispatch = alerta.tipo == "DESPACHO_PENDIENTE"
    raw_lines = payload.get("items", []) if dispatch else payload.get("lineas", [payload])
    adjustment = alerta.tipo == "AJUSTE_PENDIENTE"
    if adjustment:
        raw_lines = [
            {
                **payload,
                "cantidadCajas": payload["cantidad"],
                "unidadesPorCaja": 1,
                "costoTotal": payload["totalCosto"],
                "unit": "unidad",
                "lotes": [
                    {
                        "loteId": payload["loteId"],
                        "cantidad": payload["cantidad"],
                        "costoUnitario": payload["costoUnitario"],
                    }
                ],
            }
        ]
    requested_units: dict[str, int] = {}
    for line in raw_lines:
        product_id = line["productoId"]
        units = int(
            line["cantidad"] if dispatch else line["cantidadCajas"] * line["unidadesPorCaja"]
        )
        requested_units[product_id] = requested_units.get(product_id, 0) + units
    lines = []
    for index, line in enumerate(raw_lines):
        product = await uow.productos.find_by_id(uuid.UUID(line["productoId"]))
        units = int(
            line["cantidad"] if dispatch else line["cantidadCajas"] * line["unidadesPorCaja"]
        )
        lots = line.get("lotes", [])
        if dispatch:
            total = (
                Decimal(line["totalCosto"])
                if not lots and line.get("totalCosto") is not None
                else sum(
                    (Decimal(str(lot["costoUnitario"])) * int(lot["cantidad"]) for lot in lots),
                    Decimal(0),
                )
            )
            unit_cost = total / units if units else Decimal(0)
        else:
            total = (
                Decimal(str(line["costoTotal"]))
                if line.get("costoTotal") is not None
                else Decimal(str(line["costoUnitario"])) * units
            )
            unit_cost = total / units if units else Decimal(0)
        lines.append(
            {
                "lineId": str(line.get("lineId") or index),
                "productoId": line["productoId"],
                "productoNombre": product.nombre
                if product
                else line.get("productoNombre", "Producto no disponible"),
                "presentacion": line.get("unit", "unidad" if dispatch else "caja"),
                "cantidadPresentacion": line.get(
                    "cantidadSolicitada", line.get("cantidadCajas", units)
                ),
                "unidadesPorCaja": line.get("unidadesPorCaja"),
                "cantidad": units,
                "costoUnitario": str(unit_cost),
                "totalCosto": str(total),
                "lotes": lots,
                "bajoMinimo": bool(
                    (dispatch or (adjustment and units < 0))
                    and product
                    and product.stock_actual
                    + (
                        requested_units[line["productoId"]]
                        if adjustment
                        else -requested_units[line["productoId"]]
                    )
                    < product.stock_minimo
                ),
            }
        )
    requester = (
        await uow.usuarios.find_by_id(request.id_usuario_solicitante)
        if request.id_usuario_solicitante
        else None
    )
    preview = None
    preview_available = True
    if dispatch:
        from app.services.dispatch_service import DispatchService

        service = DispatchService(uow)
        preview_method = getattr(service, "preview_payload", None)
        if preview_method is None:
            preview_available = False
        else:
            preview = await preview_method(payload)
    return {
        "id": str(alerta.id),
        "tipo": alerta.tipo,
        "estado": request.estado,
        "comentarioDevolucion": uow.solicitudes.return_comment(request),
        "autoaprobada": request.autoaprobada,
        "lineas": lines,
        "totalUnidades": sum(line["cantidad"] for line in lines),
        "totalCosto": str(sum((Decimal(line["totalCosto"]) for line in lines), Decimal(0))),
        "solicitante": {
            "id": str(request.id_usuario_solicitante),
            "nombre": requester.nombre if requester else None,
        },
        "createdAt": alerta.created_at.isoformat(),
        "esperaSegundos": max(0, int((datetime.now(UTC) - alerta.created_at).total_seconds())),
        "header": payload.get(
            "header",
            {
                "numeroFactura": payload.get("numeroFactura"),
                "proveedorId": payload.get("proveedorId"),
            },
        ),
        "destino": payload.get("destino"),
        "observaciones": payload.get("observaciones"),
        "motivo": payload.get("motivo"),
        "detalle": payload.get("detalle"),
        "preview": preview,
        "previewDisponible": preview_available,
    }


@router.get("/{alert_id}/detail")
async def request_detail(
    alert_id: uuid.UUID,
    current_user: Annotated[CurrentUser, Depends(get_current_user)],
) -> dict:
    async with AsyncUnitOfWork() as uow:
        alerta = await uow.alertas.find_by_id(alert_id)
        if not alerta:
            raise not_found("Solicitud")
        if alerta.tipo not in uow.alertas.auth_alert_types:
            if (
                current_user.role != "ADMIN"
                and str(alerta.id_usuario_solicitante) != current_user.id
            ):
                raise forbidden("Solo el solicitante o un administrador puede ver esta solicitud.")
            raise validation_error("Esta alerta no es una solicitud de autorización.")
        request = await uow.solicitudes.for_alert(alerta.id)
        if current_user.role != "ADMIN" and str(request.id_usuario_solicitante) != current_user.id:
            raise forbidden("Solo el solicitante o un administrador puede ver esta solicitud.")
        return {"data": await _request_detail(uow, alerta)}


@router.post("/{alert_id}/cancel")
async def cancel_request(
    alert_id: uuid.UUID,
    current_user: Annotated[CurrentUser, Depends(get_current_user)],
) -> dict:
    async with AsyncUnitOfWork() as uow:
        alerta = await uow.alertas.find_by_id(alert_id)
        if not alerta:
            raise not_found("Solicitud")
        if alerta.tipo not in uow.alertas.auth_alert_types:
            if str(alerta.id_usuario_solicitante) != current_user.id:
                raise forbidden("Solo el solicitante puede cancelar esta solicitud.")
            raise validation_error("Esta alerta no es una solicitud de autorización.")
        request = await uow.solicitudes.for_alert(alerta.id)
        if str(request.id_usuario_solicitante) != current_user.id:
            raise forbidden("Solo el solicitante puede cancelar esta solicitud.")
        if not await uow.alertas.claim_for_resolution(
            alert_id, "CANCELADA", uuid.UUID(current_user.id), "Cancelada por el solicitante"
        ):
            raise conflict("Esta solicitud ya fue procesada.")
        if alerta.tipo == "DESPACHO_PENDIENTE":
            from app.services.dispatch_service import DispatchService

            await DispatchService(uow).reject_from_payload(
                await uow.solicitudes.payload_for_alert(alerta.id), "CANCELADO"
            )
        await uow.commit()
        return {"data": {"alertaId": str(alert_id), "estado": "CANCELADA"}}


@router.post("/{alert_id}/read", status_code=204)
async def mark_read(alert_id: uuid.UUID, _: AdminOnly) -> None:
    async with AsyncUnitOfWork() as uow:
        a = await uow.alertas.find_by_id(alert_id)
        if not a:
            raise not_found("Alerta")
        await uow.alertas.mark_read(alert_id)
        await uow.commit()


@router.post("/mark-all-read", status_code=204)
async def mark_all_read(_: AdminOnly) -> None:
    async with AsyncUnitOfWork() as uow:
        await uow.alertas.mark_all_read()
        await uow.commit()


@router.post("/{alert_id}/approve")
async def approve_alert(alert_id: uuid.UUID, current_user: AdminOnly) -> dict:
    import uuid as _uuid

    async with AsyncUnitOfWork() as uow:
        alerta = await uow.alertas.find_by_id(alert_id)
        if not alerta:
            raise not_found("Alerta")
        if alerta.tipo not in auth_alert_types:
            raise validation_error("Solo se pueden aprobar solicitudes de autorización.")
        approver_id = _uuid.UUID(current_user.id)

        if not await uow.alertas.claim_for_resolution(alert_id, "APROBADA", approver_id, None):
            raise conflict("Esta alerta ya fue procesada.")

        payload = await uow.solicitudes.payload_for_alert(alerta.id)
        today = business_today(business_tz(await load_policy(uow)))
        if alerta.tipo == "INGRESO_PENDIENTE":
            from app.services.ingress_service import IngressService

            result = await IngressService(uow).execute_from_payload(
                payload, approver_id, today=today
            )
        elif alerta.tipo == "AJUSTE_PENDIENTE":
            from app.services.adjustment_service import AdjustmentService

            result = await AdjustmentService(uow).execute_from_payload(payload, approver_id)
        else:
            from app.services.dispatch_service import DispatchService

            result = await DispatchService(uow).execute_from_payload(
                payload, approver_id, today=today
            )

        request = await uow.solicitudes.for_alert(alert_id)
        if request.autoaprobada:
            approver = await uow.usuarios.find_by_id(approver_id)
            if approver is None:
                raise not_found("Usuario")
            await uow.alertas.create_self_approval_alert(request, approver.nombre, today)
        await uow.commit()
        return {
            "data": {
                **result,
                "alertaId": str(alert_id),
                "estado": "APROBADA",
                "autoaprobada": request.autoaprobada,
            }
        }


@router.post("/{alert_id}/return")
async def return_alert(alert_id: uuid.UUID, current_user: AdminOnly, body: ReturnBody) -> dict:
    comentario = body.comentario.strip()
    if not comentario:
        raise validation_error("Indica el comentario para corregir la solicitud.")
    async with AsyncUnitOfWork() as uow:
        alerta = await uow.alertas.find_by_id(alert_id)
        if not alerta:
            raise not_found("Alerta")
        if alerta.tipo not in auth_alert_types:
            raise validation_error("Solo se pueden devolver solicitudes de autorización.")
        if not await uow.solicitudes.return_for_correction(
            alert_id, uuid.UUID(current_user.id), comentario
        ):
            raise conflict("Esta solicitud ya fue procesada.")
        await uow.commit()
        return {"data": {"alertaId": str(alert_id), "estado": "DEVUELTA"}}


@router.post("/{alert_id}/reject", status_code=200)
async def reject_alert(
    alert_id: uuid.UUID, current_user: AdminOnly, body: RejectBody | None = None
) -> dict:
    async with AsyncUnitOfWork() as uow:
        alerta = await uow.alertas.find_by_id(alert_id)
        if not alerta:
            raise not_found("Alerta")
        if alerta.tipo not in auth_alert_types:
            raise validation_error("Solo se pueden rechazar solicitudes de autorización.")
        if not await uow.alertas.claim_for_resolution(
            alert_id, "RECHAZADA", uuid.UUID(current_user.id), body.motivo if body else None
        ):
            raise conflict("Esta alerta ya fue procesada.")
        if alerta.tipo == "DESPACHO_PENDIENTE":
            from app.services.dispatch_service import DispatchService

            await DispatchService(uow).reject_from_payload(
                await uow.solicitudes.payload_for_alert(alerta.id)
            )
        await uow.commit()
        return {"data": {"alertaId": str(alert_id), "estado": "RECHAZADA"}}


@router.post("/run-evaluation", status_code=202)
async def run_evaluation(_: AdminOnly) -> dict:
    from app.tasks.expiring_lots import _run as run_expiring_lots_evaluation
    from app.tasks.low_stock import run_low_stock_evaluation

    await run_low_stock_evaluation()
    await run_expiring_lots_evaluation()
    async with AsyncUnitOfWork() as uow:
        return {
            "data": {
                "status": "evaluated",
                "stockBajo": await uow.alertas.count_filtered(tipo="STOCK_MINIMO"),
                "porVencer": await uow.alertas.count_filtered(tipo="VENCIMIENTO"),
            }
        }


@router.post("/evaluate", status_code=202)
async def evaluate_now(current_user: AdminOnly) -> dict:
    return await run_evaluation(current_user)
