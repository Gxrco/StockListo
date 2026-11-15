from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from pydantic import Field

from app.core.problems import conflict, forbidden, not_found, validation_error
from app.core.security import CurrentUser, get_current_user, require_role
from app.db.uow import AsyncUnitOfWork
from app.models.alerta_sistema import AlertaSistema
from app.repositories.alerta_repo import auth_alert_types
from app.schemas.common import CamelModel

router = APIRouter()
AdminOnly = Annotated[CurrentUser, Depends(require_role("ADMIN"))]


class RejectBody(CamelModel):
    motivo: str | None = Field(default=None, max_length=500)


def _payload_product_name(a: AlertaSistema) -> str | None:
    if a.producto:
        return a.producto.nombre
    if not a.payload_json:
        return None
    try:
        payload = json.loads(a.payload_json)
    except json.JSONDecodeError:
        return None
    if isinstance(payload.get("productoNombre"), str):
        return payload["productoNombre"]
    items = payload.get("items", payload.get("lineas"))
    if isinstance(items, list):
        names: list[str] = []
        for item in items:
            if not isinstance(item, dict):
                continue
            nombre = item.get("productoNombre")
            if isinstance(nombre, str):
                names.append(nombre)
        if names:
            return ", ".join(names)
    return None


def _serialize_alert(a: AlertaSistema) -> dict:
    is_auth = a.tipo in auth_alert_types
    is_archived = a.estado != "PENDIENTE" if is_auth else a.leida or a.estado != "PENDIENTE"
    return {
        "id": str(a.id),
        "tipo": a.tipo,
        "severidad": a.severidad,
        "estado": a.estado,
        "detalle": a.detalle,
        "leida": a.leida,
        "productoId": str(a.id_producto) if a.id_producto else None,
        "productoNombre": _payload_product_name(a),
        "solicitanteNombre": a.usuario_solicitante.nombre if a.usuario_solicitante else None,
        "resolutorId": str(a.id_usuario_resolutor) if a.id_usuario_resolutor else None,
        "resolutorNombre": a.usuario_resolutor.nombre if a.usuario_resolutor else None,
        "fechaResolucion": a.fecha_resolucion.isoformat() if a.fecha_resolucion else None,
        "motivoResolucion": a.motivo_resolucion,
        "requiereAccion": is_auth and a.estado == "PENDIENTE",
        "archivada": is_archived,
        "fechaEvaluacion": a.fecha_evaluacion_dia.isoformat(),
        "createdAt": a.created_at.isoformat(),
    }


@router.get("")
async def list_alerts(
    _: AdminOnly,
    status: str | None = None,
    type_: str | None = Query(default=None, alias="type"),
    tipo: str | None = None,
    archived: bool = False,
    limit: int = Query(default=50, le=200),
) -> dict:
    async with AsyncUnitOfWork() as uow:
        alerts = await uow.alertas.list_paginated(
            status=status, tipo=tipo or type_, archived=archived, limit=limit
        )
        unread = await uow.alertas.count_unread()
        return {
            "data": [_serialize_alert(a) for a in alerts],
            "meta": {"unreadCount": unread},
        }


def _request_totals(a: AlertaSistema) -> dict:
    try:
        payload = json.loads(a.payload_json or "{}")
        if not isinstance(payload, dict):
            return {"totalUnidades": None, "totalCosto": None}
        if payload.get("version") == 2 and payload.get("tipo") == "INGRESO_LOTE":
            lines = payload["lineas"]
            return {
                "totalUnidades": sum(
                    line["cantidadCajas"] * line["unidadesPorCaja"] for line in lines
                ),
                "totalCosto": str(
                    sum(
                        (
                            Decimal(str(line["costoTotal"]))
                            if line.get("costoTotal") is not None
                            else Decimal(str(line["costoUnitario"]))
                            * line["cantidadCajas"]
                            * line["unidadesPorCaja"]
                            for line in lines
                        ),
                        Decimal(0),
                    )
                ),
            }
        units = payload.get("totalUnidades")
        if units is None and a.tipo == "INGRESO_PENDIENTE":
            units = payload["cantidadCajas"] * payload["unidadesPorCaja"]
        cost = payload.get("totalCosto", payload.get("costoTotal"))
        if cost is None and payload.get("costoUnitario") is not None and units is not None:
            cost = Decimal(str(payload["costoUnitario"])) * Decimal(str(units))
        return {"totalUnidades": units, "totalCosto": str(cost) if cost is not None else None}
    except (ValueError, TypeError, KeyError, InvalidOperation):
        return {"totalUnidades": None, "totalCosto": None}


@router.get("/mine")
async def list_my_alerts(
    current_user: Annotated[CurrentUser, Depends(get_current_user)],
    limit: int = Query(default=50, ge=1, le=200),
    cursor: str | None = None,
) -> dict:
    position = None
    if cursor:
        try:
            timestamp, alert_id = cursor.rsplit("|", 1)
            created_at = datetime.fromisoformat(timestamp)
            if created_at.tzinfo is None:
                raise ValueError
            position = (created_at, uuid.UUID(alert_id))
        except ValueError:
            raise validation_error("Cursor de solicitudes inválido.") from None
    async with AsyncUnitOfWork() as uow:
        rows = await uow.alertas.list_for_requester(uuid.UUID(current_user.id), limit + 1, position)
        page = rows[:limit]
        next_cursor = None
        if len(rows) > limit:
            last = page[-1]
            next_cursor = f"{last.created_at.isoformat()}|{last.id}"
        return {
            "data": [{**_serialize_alert(a), **_request_totals(a)} for a in page],
            "meta": {"limit": limit, "nextCursor": next_cursor},
        }


async def _request_detail(uow: AsyncUnitOfWork, alerta: AlertaSistema) -> dict:
    payload = json.loads(alerta.payload_json or "{}")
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
            total = sum(
                (Decimal(str(lot["costoUnitario"])) * int(lot["cantidad"]) for lot in lots),
                Decimal(0),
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
        await uow.usuarios.find_by_id(alerta.id_usuario_solicitante)
        if alerta.id_usuario_solicitante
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
        "estado": alerta.estado,
        "lineas": lines,
        "totalUnidades": sum(line["cantidad"] for line in lines),
        "totalCosto": str(sum((Decimal(line["totalCosto"]) for line in lines), Decimal(0))),
        "solicitante": {
            "id": str(alerta.id_usuario_solicitante) if alerta.id_usuario_solicitante else None,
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
        if current_user.role != "ADMIN" and str(alerta.id_usuario_solicitante) != current_user.id:
            raise forbidden("Solo el solicitante o un administrador puede ver esta solicitud.")
        if alerta.tipo not in uow.alertas.auth_alert_types:
            raise validation_error("Esta alerta no es una solicitud de autorización.")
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
        if str(alerta.id_usuario_solicitante) != current_user.id:
            raise forbidden("Solo el solicitante puede cancelar esta solicitud.")
        if alerta.tipo not in uow.alertas.auth_alert_types:
            raise validation_error("Esta alerta no es una solicitud de autorización.")
        if not await uow.alertas.claim_for_resolution(
            alert_id, "CANCELADA", uuid.UUID(current_user.id), "Cancelada por el solicitante"
        ):
            raise conflict("Esta solicitud ya fue procesada.")
        if alerta.tipo == "DESPACHO_PENDIENTE" and alerta.payload_json:
            from app.services.dispatch_service import DispatchService

            await DispatchService(uow).reject_from_payload(json.loads(alerta.payload_json))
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
        if not alerta.payload_json:
            raise validation_error("Esta alerta no tiene payload ejecutable.")

        payload = json.loads(alerta.payload_json)
        approver_id = _uuid.UUID(current_user.id)

        if not await uow.alertas.claim_for_resolution(alert_id, "APROBADA", approver_id, None):
            raise conflict("Esta alerta ya fue procesada.")

        if alerta.tipo == "INGRESO_PENDIENTE":
            from app.services.ingress_service import IngressService

            result = await IngressService(uow).execute_from_payload(payload, approver_id)
        elif alerta.tipo == "AJUSTE_PENDIENTE":
            from app.services.adjustment_service import AdjustmentService

            result = await AdjustmentService(uow).execute_from_payload(payload, approver_id)
        else:
            from app.services.dispatch_service import DispatchService

            result = await DispatchService(uow).execute_from_payload(payload, approver_id)

        await uow.commit()
        return {"data": {**result, "alertaId": str(alert_id), "estado": "APROBADA"}}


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
        if alerta.tipo == "DESPACHO_PENDIENTE" and alerta.payload_json:
            from app.services.dispatch_service import DispatchService

            await DispatchService(uow).reject_from_payload(json.loads(alerta.payload_json))
        await uow.commit()
        return {"data": {"alertaId": str(alert_id), "estado": "RECHAZADA"}}


@router.post("/run-evaluation", status_code=202)
async def run_evaluation(_: AdminOnly) -> dict:
    from app.tasks.expiring_lots import _run as run_expiring_lots_evaluation
    from app.tasks.low_stock import run_low_stock_evaluation

    await run_low_stock_evaluation()
    await run_expiring_lots_evaluation()
    return {"data": {"status": "evaluated"}}


@router.post("/evaluate", status_code=202)
async def evaluate_now(current_user: AdminOnly) -> dict:
    return await run_evaluation(current_user)
