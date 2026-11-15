"""Append-only lot corrections. Replay never commits; resolution owns its transaction."""

from __future__ import annotations

import uuid
from decimal import ROUND_HALF_UP, Decimal

from app.core.problems import forbidden, invalid_credentials, not_found, validation_error
from app.db.uow import AsyncUnitOfWork
from app.models.despacho import Despacho, DespachoLinea
from app.models.lote import Lote
from app.models.movimiento_kardex import MovimientoKardex
from app.models.producto import Producto
from app.schemas.ajuste import AjusteCreate, DevolucionCreate


class AdjustmentService:
    def __init__(self, uow: AsyncUnitOfWork) -> None:
        self.uow = uow

    async def register(
        self, body: AjusteCreate | DevolucionCreate, usuario_id: uuid.UUID, usuario_role: str
    ) -> dict:
        if usuario_role not in ("ADMIN", "OPERATOR"):
            raise forbidden()
        payload, locked_rows = await self.correction_payload(body, usuario_id)
        _, product, _, _ = locked_rows
        if usuario_role == "OPERATOR":
            alert = await self.uow.alertas.create_auth_alert(
                tipo="AJUSTE_PENDIENTE",
                severidad="INFO",
                detalle=f"{payload['tipo']}: {body.cantidad} unidades de {product.nombre}"[:500],
                payload=payload,
                id_usuario_solicitante=usuario_id,
            )
            result = {"requiresAuthorization": True, "alertaId": str(alert.id)}
        else:
            result = await self.execute_from_payload(payload, None, locked_rows=locked_rows)
        await self.uow.commit()
        return result

    async def correction_payload(
        self, body: AjusteCreate | DevolucionCreate, usuario_id: uuid.UUID
    ) -> tuple[dict, tuple[Lote, Producto, DespachoLinea | None, Despacho | None]]:
        payload = {
            "version": 2,
            "tipo": "AJUSTE" if isinstance(body, AjusteCreate) else "DEVOLUCION",
            "usuarioId": str(usuario_id),
            **body.model_dump(mode="json", by_alias=True),
        }
        locked_rows = await self._resolve(body)
        lot, product, _, _ = locked_rows
        payload.update(
            loteId=str(lot.id),
            productoId=str(product.id),
            productoNombre=product.nombre,
            costoUnitario=str(lot.costo_unitario),
            totalUnidades=body.cantidad,
            totalCosto=str(lot.costo_unitario * body.cantidad),
        )
        return payload, locked_rows

    async def _resolve(
        self, body: AjusteCreate | DevolucionCreate
    ) -> tuple[Lote, Producto, DespachoLinea | None, Despacho | None]:
        line = None
        note = None
        if isinstance(body, DevolucionCreate):
            # Read the references first; lock lot, product, then line before any writes.
            line = await self.uow.session.get(DespachoLinea, body.linea_id)
            if not line or line.id_despacho != body.despacho_id:
                raise not_found("Línea de despacho")
            note = await self.uow.despachos.get(body.despacho_id)
            if not note or note.estado != "EJECUTADO":
                raise validation_error("Solo se puede devolver un despacho ejecutado.")
            lot_id = line.id_lote
        else:
            lot_id = body.lote_id
        lot = await self.uow.lotes.get_for_update(lot_id)
        if not lot:
            raise not_found("Lote")
        product = await self.uow.productos.get_for_update(lot.id_producto)
        if not product or not product.activo:
            raise not_found("Producto activo")
        if isinstance(body, DevolucionCreate):
            line = await self.uow.despachos.line_for_update(body.linea_id)
            if not line or line.id_despacho != body.despacho_id:
                raise not_found("Línea de despacho")
            if body.cantidad > line.cantidad - line.cantidad_devuelta:
                raise validation_error("La cantidad supera las unidades pendientes de devolución.")
        if not 0 <= lot.cantidad_actual + body.cantidad <= lot.cantidad_inicial:
            raise validation_error(
                "El ajuste debe mantener el lote entre cero y su cantidad inicial."
            )
        if product.stock_actual + body.cantidad < 0:
            raise validation_error("El stock del producto no puede ser negativo.")
        return lot, product, line, note

    async def execute_from_payload(
        self,
        payload: dict,
        approver_id: uuid.UUID | None,
        *,
        locked_rows: tuple[Lote, Producto, DespachoLinea | None, Despacho | None] | None = None,
    ) -> dict:
        if payload.get("version") != 2 or payload.get("tipo") not in ("AJUSTE", "DEVOLUCION"):
            raise validation_error("Payload de ajuste inválido.")
        body = (AjusteCreate if payload["tipo"] == "AJUSTE" else DevolucionCreate).model_validate(
            payload
        )
        if locked_rows is None:
            locked_rows = await self._resolve(body)
        lot, product, line, note = locked_rows
        requester_id = uuid.UUID(payload["usuarioId"])
        requester = await self.uow.usuarios.find_by_id(requester_id)
        if approver_id:
            approver = await self.uow.usuarios.find_by_id(approver_id)
            if not approver or not approver.activo:
                raise invalid_credentials()
        if not requester or not requester.activo:
            if not approver_id:
                raise invalid_credentials()
            requester_id = approver_id
        old_stock = product.stock_actual
        new_stock = old_stock + body.cantidad
        if body.cantidad > 0:
            product.costo_promedio_ponderado = (
                (product.costo_promedio_ponderado * old_stock + lot.costo_unitario * body.cantidad)
                / new_stock
            ).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)
        product.stock_actual = new_stock
        lot.cantidad_actual += body.cantidad
        if line:
            line.cantidad_devuelta += body.cantidad
        adjustment_id = uuid.uuid4()
        description = body.motivo or "Devolución"
        if isinstance(body, AjusteCreate) and body.detalle:
            description += f": {body.detalle}"
        movement = MovimientoKardex(
            id=adjustment_id,
            tipo=payload["tipo"],
            id_producto=product.id,
            id_lote=lot.id,
            id_usuario=requester_id,
            id_usuario_autoriza=approver_id,
            cantidad=body.cantidad,
            costo_unitario=lot.costo_unitario,
            saldo_post_movimiento=new_stock,
            referencia=f"DEV-{note.numero}" if note else str(adjustment_id),
            descripcion=description,
        )
        if note:
            movement.id_despacho = note.id
        await self.uow.kardex.append_movement(movement)
        return {
            "ajusteId": str(adjustment_id),
            "movimientoId": str(movement.id),
            "loteId": str(lot.id),
            "stockResultante": new_stock,
            "cantidadActual": lot.cantidad_actual,
        }
