"""Stock ingress service — smart quantification and atomic Kardex append."""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, time
from decimal import ROUND_HALF_UP, Decimal

from app.core.clock import business_today, business_tz
from app.core.policy import load_policy, needs_authorization
from app.core.problems import invalid_credentials, not_found, validation_error
from app.db.uow import AsyncUnitOfWork
from app.models.lote import Lote
from app.models.movimiento_kardex import MovimientoKardex
from app.models.producto import Producto
from app.schemas.ingress import StockIngressBatchCreate


class IngressService:
    def __init__(self, uow: AsyncUnitOfWork) -> None:
        self.uow = uow

    async def register(
        self,
        *,
        producto_id: uuid.UUID,
        usuario_id: uuid.UUID,
        usuario_role: str,
        proveedor_id: uuid.UUID | None,
        cantidad_cajas: int,
        unidades_por_caja: int,
        costo_total: Decimal | None,
        costo_unitario: Decimal | None,
        fecha_vencimiento: date | None,
        numero_factura: str | None,
        descripcion: str | None,
    ) -> dict:
        policy = await load_policy(self.uow)
        today = business_today(business_tz(policy))
        await self._validate_ingress(
            cantidad_cajas,
            unidades_por_caja,
            costo_total,
            costo_unitario,
            fecha_vencimiento,
            today=today,
        )

        producto = (await self._lock_products({producto_id}))[producto_id]
        if not producto or not producto.activo:
            raise not_found("Producto")

        cantidad_unidades, total, _ = self._ingress_totals(
            cantidad_cajas, unidades_por_caja, costo_total, costo_unitario
        )
        if needs_authorization(usuario_role, "INGRESO", cantidad_unidades, total, policy):
            usuario = await self.uow.usuarios.find_by_id(usuario_id)
            if not usuario or not usuario.activo:
                raise invalid_credentials(
                    "La sesión ya no corresponde a un usuario activo. Inicia sesión de nuevo."
                )
            payload = {
                "tipo": "INGRESO",
                "productoId": str(producto_id),
                "productoNombre": producto.nombre,
                "usuarioId": str(usuario_id),
                "proveedorId": str(proveedor_id) if proveedor_id else None,
                "cantidadCajas": cantidad_cajas,
                "unidadesPorCaja": unidades_por_caja,
                "costoTotal": str(costo_total) if costo_total else None,
                "costoUnitario": str(costo_unitario) if costo_unitario else None,
                "fechaVencimiento": fecha_vencimiento.isoformat() if fecha_vencimiento else None,
                "numeroFactura": numero_factura,
                "descripcion": descripcion,
            }
            alerta = await self.uow.alertas.create_auth_alert(
                tipo="INGRESO_PENDIENTE",
                severidad="INFO",
                detalle=f"Ingreso pendiente: {cantidad_cajas} cajas de {producto.nombre} por {self._usuario_nombre(usuario)}",
                payload=payload,
                id_usuario_solicitante=usuario_id,
                id_producto=producto_id,
            )
            await self.uow.commit()
            return {"requiresAuthorization": True, "alertaId": str(alerta.id)}

        result = await self._execute_ingress(
            producto_id=producto_id,
            usuario_id=usuario_id,
            approver_id=None,
            proveedor_id=proveedor_id,
            cantidad_cajas=cantidad_cajas,
            unidades_por_caja=unidades_por_caja,
            costo_total=costo_total,
            costo_unitario=costo_unitario,
            fecha_vencimiento=fecha_vencimiento,
            numero_factura=numero_factura,
            descripcion=descripcion,
            locked_product=producto,
            today=today,
        )
        await self.uow.commit()
        return result

    async def _validate_batch(self, body: StockIngressBatchCreate, *, today: date) -> None:
        if body.header.proveedor_id and not await self.uow.proveedores.find_by_id(
            body.header.proveedor_id
        ):
            raise not_found("Proveedor")
        for line in body.lineas:
            await self._validate_ingress(
                line.cantidad_cajas,
                line.unidades_por_caja,
                line.costo_total,
                line.costo_unitario,
                line.fecha_vencimiento,
                today=today,
            )
            producto = await self.uow.productos.find_by_id(line.producto_id)
            if not producto or not producto.activo:
                raise not_found("Producto")

    async def register_batch(
        self, body: StockIngressBatchCreate, usuario_id: uuid.UUID, usuario_role: str
    ) -> dict:
        policy = await load_policy(self.uow)
        today = business_today(business_tz(policy))
        await self._validate_batch(body, today=today)
        totals = [
            self._ingress_totals(
                line.cantidad_cajas, line.unidades_por_caja, line.costo_total, line.costo_unitario
            )
            for line in body.lineas
        ]
        units = sum(item[0] for item in totals)
        amount = sum((item[1] for item in totals), Decimal("0"))
        locked_products = await self._lock_products({line.producto_id for line in body.lineas})
        if needs_authorization(usuario_role, "INGRESO", units, amount, policy):
            usuario = await self.uow.usuarios.find_by_id(usuario_id)
            if not usuario or not usuario.activo:
                raise invalid_credentials("Inicia sesión de nuevo.")
            payload = {
                "version": 2,
                "tipo": "INGRESO_LOTE",
                "usuarioId": str(usuario_id),
                **body.model_dump(mode="json", by_alias=True),
            }
            detalle = (
                f"Ingreso pendiente: {len(body.lineas)} líneas, "
                f"factura {body.header.numero_factura or 'S/N'} — "
                f"solicitado por {self._usuario_nombre(usuario)}"
            )[:500]
            alerta = await self.uow.alertas.create_auth_alert(
                tipo="INGRESO_PENDIENTE",
                severidad="INFO",
                detalle=detalle,
                payload=payload,
                id_usuario_solicitante=usuario_id,
                id_producto=None,
            )
            result = {"requiresAuthorization": True, "alertaId": str(alerta.id)}
        else:
            result = await self._execute_batch(body, usuario_id, None, locked_products, today=today)
        await self.uow.commit()
        return result

    async def correction_payload(
        self, body: StockIngressBatchCreate, usuario_id: uuid.UUID
    ) -> dict:
        today = business_today(business_tz(await load_policy(self.uow)))
        await self._validate_batch(body, today=today)
        await self._lock_products({line.producto_id for line in body.lineas})
        return {
            "version": 2,
            "tipo": "INGRESO_LOTE",
            "usuarioId": str(usuario_id),
            **body.model_dump(mode="json", by_alias=True),
        }

    async def _lock_products(self, product_ids: set[uuid.UUID]) -> dict[uuid.UUID, Producto]:
        # Ingress creates new lots; only existing products need locks, all before writes.
        products = {}
        for product_id in sorted(product_ids):
            product = await self.uow.productos.get_for_update(product_id)
            if not product or not product.activo:
                raise not_found("Producto")
            products[product_id] = product
        return products

    async def _execute_batch(
        self,
        body: StockIngressBatchCreate,
        usuario_id: uuid.UUID,
        approver_id: uuid.UUID | None,
        locked_products: dict[uuid.UUID, Producto] | None = None,
        *,
        today: date,
    ) -> dict:
        # Validate every line before writing, including dates at approval time.
        await self._validate_batch(body, today=today)
        if locked_products is None:
            locked_products = await self._lock_products({line.producto_id for line in body.lineas})
        results = []
        for line in body.lineas:
            results.append(
                await self._execute_ingress(
                    **line.model_dump(),
                    usuario_id=usuario_id,
                    approver_id=approver_id,
                    proveedor_id=body.header.proveedor_id,
                    numero_factura=body.header.numero_factura,
                    fecha=body.header.fecha,
                    locked_product=locked_products[line.producto_id],
                    today=today,
                )
            )
        return {
            "lineas": results,
            "cantidadUnidades": sum(line["cantidadUnidades"] for line in results),
            "costoTotal": str(sum((Decimal(line["costoTotal"]) for line in results), Decimal("0"))),
        }

    async def _validate_ingress(
        self,
        cantidad_cajas: int,
        unidades_por_caja: int,
        costo_total: Decimal | None,
        costo_unitario: Decimal | None,
        fecha_vencimiento: date | None,
        *,
        today: date,
    ) -> None:
        if cantidad_cajas <= 0:
            raise validation_error("cantidad_cajas debe ser mayor a 0.")
        if unidades_por_caja < 1:
            raise validation_error("unidades_por_caja debe ser al menos 1.")
        if costo_total is None and costo_unitario is None:
            raise validation_error("Se requiere costo_total o costo_unitario.")
        if costo_total is not None and costo_unitario is not None:
            raise validation_error("Proporciona solo costo_total o costo_unitario, no ambos.")
        for cost in (costo_total, costo_unitario):
            if cost is not None and (not cost.is_finite() or cost <= 0):
                raise validation_error("El costo debe ser mayor a 0.")
        if fecha_vencimiento and fecha_vencimiento <= today:
            raise validation_error("fecha_vencimiento debe ser posterior a hoy.")

    async def execute_from_payload(
        self, payload: dict, approver_id: uuid.UUID, *, today: date | None = None
    ) -> dict:
        """Execute a previously stored pending ingress payload."""
        if today is None:
            today = business_today(business_tz(await load_policy(self.uow)))
        if payload.get("version") == 2 and payload.get("tipo") == "INGRESO_LOTE":
            body = StockIngressBatchCreate.model_validate(payload)
            return await self._execute_batch(
                body, uuid.UUID(payload["usuarioId"]), approver_id, today=today
            )

        return await self._execute_ingress(
            producto_id=uuid.UUID(payload["productoId"]),
            usuario_id=uuid.UUID(payload["usuarioId"]),
            approver_id=approver_id,
            proveedor_id=uuid.UUID(payload["proveedorId"]) if payload.get("proveedorId") else None,
            cantidad_cajas=payload["cantidadCajas"],
            unidades_por_caja=payload["unidadesPorCaja"],
            costo_total=Decimal(payload["costoTotal"]) if payload.get("costoTotal") else None,
            costo_unitario=Decimal(payload["costoUnitario"])
            if payload.get("costoUnitario")
            else None,
            fecha_vencimiento=date.fromisoformat(payload["fechaVencimiento"])
            if payload.get("fechaVencimiento")
            else None,
            numero_factura=payload.get("numeroFactura"),
            descripcion=payload.get("descripcion"),
            today=today,
        )

    async def _execute_ingress(
        self,
        *,
        producto_id: uuid.UUID,
        usuario_id: uuid.UUID,
        approver_id: uuid.UUID | None,
        proveedor_id: uuid.UUID | None,
        cantidad_cajas: int,
        unidades_por_caja: int,
        costo_total: Decimal | None,
        costo_unitario: Decimal | None,
        fecha_vencimiento: date | None,
        numero_factura: str | None,
        descripcion: str | None,
        fecha: date | None = None,
        locked_product: Producto | None = None,
        today: date,
    ) -> dict:
        await self._validate_ingress(
            cantidad_cajas,
            unidades_por_caja,
            costo_total,
            costo_unitario,
            fecha_vencimiento,
            today=today,
        )
        cantidad_unidades, ct, cu = self._ingress_totals(
            cantidad_cajas, unidades_por_caja, costo_total, costo_unitario
        )

        producto = locked_product
        if producto is None:
            producto = (await self._lock_products({producto_id}))[producto_id]
        if not producto or not producto.activo:
            raise not_found("Producto")
        if approver_id is not None:
            approver = await self.uow.usuarios.find_by_id(approver_id)
            if not approver or not approver.activo:
                raise invalid_credentials(
                    "La sesión ya no corresponde a un usuario activo. Inicia sesión de nuevo."
                )

        usuario = await self.uow.usuarios.find_by_id(usuario_id)
        movimiento_usuario_id = usuario_id
        if not usuario or not usuario.activo:
            if approver_id is None:
                raise invalid_credentials(
                    "La sesión ya no corresponde a un usuario activo. Inicia sesión de nuevo."
                )
            movimiento_usuario_id = approver_id

        lote = Lote(
            id_producto=producto_id,
            id_proveedor=proveedor_id,
            numero_factura=numero_factura,
            cantidad_inicial=cantidad_unidades,
            cantidad_actual=cantidad_unidades,
            unidades_por_caja=unidades_por_caja,
            costo_total=ct,
            costo_unitario=cu,
            fecha_vencimiento=fecha_vencimiento,
            descripcion=descripcion,
        )
        if fecha is not None:
            lote.fecha_ingreso = datetime.combine(fecha, time.min, tzinfo=UTC)
        await self.uow.lotes.add(lote)

        old_stock = producto.stock_actual
        old_wac = producto.costo_promedio_ponderado
        new_stock = old_stock + cantidad_unidades
        new_wac = (
            ((old_wac * old_stock + cu * cantidad_unidades) / new_stock).quantize(
                Decimal("0.0001"), rounding=ROUND_HALF_UP
            )
            if new_stock > 0
            else cu
        )

        producto.stock_actual = new_stock
        producto.costo_promedio_ponderado = new_wac

        movimiento = MovimientoKardex(
            tipo="INGRESO",
            id_producto=producto_id,
            id_lote=lote.id,
            id_usuario=movimiento_usuario_id,
            id_usuario_autoriza=approver_id,
            cantidad=cantidad_unidades,
            costo_unitario=cu,
            saldo_post_movimiento=new_stock,
            descripcion=descripcion or f"Ingreso lote #{numero_factura or 'S/N'}",
            referencia=numero_factura,
        )
        await self.uow.kardex.append_movement(movimiento)

        return {
            "loteId": str(lote.id),
            "movimientoId": str(movimiento.id),
            "cantidadUnidades": cantidad_unidades,
            "costoUnitario": str(cu),
            "costoTotal": str(ct),
            "stockResultante": new_stock,
        }

    @staticmethod
    def _ingress_totals(
        cantidad_cajas: int,
        unidades_por_caja: int,
        costo_total: Decimal | None,
        costo_unitario: Decimal | None,
    ) -> tuple[int, Decimal, Decimal]:
        cantidad_unidades = cantidad_cajas * unidades_por_caja
        if costo_total is not None:
            ct = costo_total
            cu = (ct / cantidad_unidades).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)
        else:
            assert costo_unitario is not None  # Validated before deriving totals.
            cu = costo_unitario
            ct = (cu * cantidad_unidades).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)
        return cantidad_unidades, ct, cu

    @staticmethod
    def _usuario_nombre(u: object) -> str:
        return getattr(u, "nombre", "Operador") if u else "Operador"
