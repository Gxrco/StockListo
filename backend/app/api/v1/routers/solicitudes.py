"""Scoped, filterable access to authorization requests and their version history."""

from __future__ import annotations

import csv
import io
import uuid
from collections.abc import AsyncIterator
from datetime import date
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from openpyxl import Workbook
from pydantic import ConfigDict, Field, ValidationError

from app.core.clock import export_disposition, export_filename, export_timestamp, load_business_tz
from app.core.problems import conflict, forbidden, not_found, validation_error
from app.core.security import CurrentUser, require_role
from app.db.uow import AsyncUnitOfWork
from app.schemas.ajuste import AjusteCreate, DevolucionCreate
from app.schemas.common import CamelModel
from app.schemas.ingress import StockIngressBatchCreate
from app.services.adjustment_service import AdjustmentService
from app.services.dispatch_service import DispatchService
from app.services.ingress_service import IngressService

router = APIRouter()
RequestUser = Annotated[CurrentUser, Depends(require_role("ADMIN", "OPERATOR"))]


class VersionBody(CamelModel):
    model_config = ConfigDict(extra="allow")
    comentario: str | None = Field(default=None, max_length=500)


class DispatchLine(CamelModel):
    producto_id: uuid.UUID
    cantidad: int = Field(gt=0, strict=True)
    unit: Literal["unidad", "caja"] = "unidad"


class DispatchCorrection(CamelModel):
    destino: str = Field(default="", max_length=160)
    observaciones: str | None = Field(default=None, max_length=500)
    lineas: list[DispatchLine] = Field(min_length=1, max_length=100)


@router.post("/{solicitud_id}/versiones")
async def correct_request(
    solicitud_id: uuid.UUID, current_user: RequestUser, body: VersionBody
) -> dict:
    async with AsyncUnitOfWork() as uow:
        request = await uow.solicitudes.get(solicitud_id)
        if not request:
            raise not_found("Solicitud")
        if str(request.id_usuario_solicitante) != current_user.id:
            raise forbidden("Solo el solicitante puede corregir esta solicitud.")
        if not await uow.solicitudes.claim_correction(request):
            raise conflict("Solo se puede corregir una solicitud devuelta.")
        raw = body.model_dump(by_alias=True, exclude={"comentario"})
        try:
            if request.tipo == "INGRESO":
                payload = await IngressService(uow).correction_payload(
                    StockIngressBatchCreate.model_validate(raw), request.id_usuario_solicitante
                )
            elif request.tipo == "DESPACHO":
                dispatch_body = DispatchCorrection.model_validate(raw)
                payload = await DispatchService(uow).correction_payload(
                    dispatch_body.model_dump(mode="json", by_alias=True),
                    request.id_usuario_solicitante,
                )
            else:
                adjustment_body = (
                    AjusteCreate if request.tipo == "AJUSTE" else DevolucionCreate
                ).model_validate(raw)
                payload, _ = await AdjustmentService(uow).correction_payload(
                    adjustment_body, request.id_usuario_solicitante
                )
        except ValidationError as exc:
            raise validation_error(
                "Revisa los datos de la corrección.",
                [
                    {"field": ".".join(map(str, error["loc"])), "message": error["msg"]}
                    for error in exc.errors()
                ],
            ) from exc
        version = await uow.solicitudes.add_correction(request, payload, body.comentario)
        await uow.commit()
        return {"data": {"solicitudId": str(request.id), "version": version, "estado": "PENDIENTE"}}


@router.get("")
async def list_requests(
    current_user: RequestUser,
    tipo: Literal["INGRESO", "DESPACHO", "AJUSTE", "DEVOLUCION"] | None = None,
    estado: Literal["PENDIENTE", "DEVUELTA", "APROBADA", "RECHAZADA", "CANCELADA", "VENCIDA"]
    | None = None,
    solicitante: uuid.UUID | None = None,
    proveedor: uuid.UUID | None = None,
    producto: uuid.UUID | None = None,
    numero_factura: str | None = Query(default=None, alias="numeroFactura", max_length=160),
    desde: date | None = None,
    hasta: date | None = None,
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=50, ge=1, le=200),
) -> dict:
    if desde and hasta and desde > hasta:
        raise validation_error("desde debe ser anterior o igual a hasta.")
    async with AsyncUnitOfWork() as uow:
        rows, total = await uow.solicitudes.page(
            owner=uuid.UUID(current_user.id) if current_user.role != "ADMIN" else None,
            tipo=tipo,
            estado=estado,
            solicitante=solicitante,
            proveedor=proveedor,
            producto=producto,
            numero_factura=numero_factura,
            desde=desde,
            hasta=hasta,
            page=page,
            limit=limit,
            tz=await load_business_tz(uow.session),
        )
        return {
            "data": [await uow.solicitudes.header(row) for row in rows],
            "meta": {"page": page, "limit": limit, "total": total},
        }


@router.get("/export")
async def export_requests(
    _: Annotated[CurrentUser, Depends(require_role("ADMIN"))],
    format: Literal["csv", "xlsx"] = "csv",
    tipo: Literal["INGRESO", "DESPACHO", "AJUSTE", "DEVOLUCION"] | None = None,
    estado: Literal["PENDIENTE", "DEVUELTA", "APROBADA", "RECHAZADA", "CANCELADA", "VENCIDA"]
    | None = None,
    solicitante: uuid.UUID | None = None,
    proveedor: uuid.UUID | None = None,
    producto: uuid.UUID | None = None,
    numero_factura: str | None = Query(default=None, alias="numeroFactura", max_length=160),
    desde: date | None = None,
    hasta: date | None = None,
) -> StreamingResponse:
    """Export every matching header, using the list repository without a row cap."""
    if desde and hasta and desde > hasta:
        raise validation_error("desde debe ser anterior o igual a hasta.")

    async with AsyncUnitOfWork() as uow:
        tz = await load_business_tz(uow.session)
    attachment = {"Content-Disposition": export_disposition(export_filename("solicitudes", tz, ext=format))}

    def csv_row(values: list) -> str:
        buffer = io.StringIO(newline="")
        csv.writer(buffer).writerow(values)
        return buffer.getvalue()

    def safe_text(value: object) -> str:
        text = str(value) if value is not None else ""
        # Quoting alone does not prevent spreadsheet formula execution.
        unsafe = text.startswith(("\t", "\r", "\n")) or text.lstrip().startswith(
            ("=", "+", "-", "@")
        )
        return "'" + text if unsafe else text

    columns = [
        "Solicitud",
        "Tipo",
        "Estado",
        "Solicitante",
        "Proveedor",
        "Factura",
        "Unidades",
        "Costo total",
        "Creada",
        "Resuelta",
        "Resolutor",
        "Motivo de resolución / comentario de devolución",
        "Versión",
        "Autoaprobada",
    ]

    async def export_rows() -> AsyncIterator[list]:
        async with AsyncUnitOfWork() as uow:
            page = 1
            while True:
                rows, total = await uow.solicitudes.page(
                    owner=None,
                    tipo=tipo,
                    estado=estado,
                    solicitante=solicitante,
                    proveedor=proveedor,
                    producto=producto,
                    numero_factura=numero_factura,
                    desde=desde,
                    hasta=hasta,
                    page=page,
                    limit=200,
                    tz=tz,
                )
                for row in rows:
                    header = await uow.solicitudes.header(row)
                    supplier = (
                        await uow.proveedores.find_by_id(row.id_proveedor)
                        if row.id_proveedor
                        else None
                    )
                    yield (
                        [
                            safe_text(header[key])
                            for key in ("referencia", "tipo", "estado", "solicitanteNombre")
                        ]
                        + [
                            safe_text(supplier.nombre if supplier else header["proveedorId"]),
                            safe_text(header["numeroFactura"]),
                            header["totalUnidades"],
                            header["totalCosto"],
                            export_timestamp(row.created_at, tz),
                            export_timestamp(row.fecha_resolucion, tz)
                            if row.fecha_resolucion else None,
                            safe_text(header["resolutorNombre"]),
                            safe_text(
                                header.get("comentarioDevolucion")
                                if header["estado"] == "DEVUELTA"
                                else header["motivoResolucion"]
                            ),
                            header["versionActual"],
                            "Sí" if header.get("autoaprobada") else "No",
                        ]
                    )
                if not rows or page * 200 >= total:
                    break
                page += 1

    if format == "xlsx":
        workbook = Workbook(write_only=True)
        sheet = workbook.create_sheet("Solicitudes")
        sheet.append(columns)
        async for values in export_rows():
            sheet.append(values)
        output = io.BytesIO()
        workbook.save(output)
        output.seek(0)
        return StreamingResponse(
            output,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers=attachment,
        )

    async def content() -> AsyncIterator[str]:
        yield "\ufeff" + csv_row(columns)
        async for values in export_rows():
            yield csv_row(values)

    return StreamingResponse(
        content(),
        media_type="text/csv; charset=utf-8",
        headers=attachment,
    )


@router.get("/{solicitud_id}")
async def request_detail(solicitud_id: uuid.UUID, current_user: RequestUser) -> dict:
    async with AsyncUnitOfWork() as uow:
        request = await uow.solicitudes.get(solicitud_id)
        if not request:
            raise not_found("Solicitud")
        if current_user.role != "ADMIN" and str(request.id_usuario_solicitante) != current_user.id:
            raise forbidden("Solo el solicitante o un administrador puede ver esta solicitud.")
        return {"data": await uow.solicitudes.detail(request)}
