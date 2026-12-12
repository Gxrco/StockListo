"""Dispatch service — Redis cart reservations + atomic SQL checkout."""

from __future__ import annotations

import json
import uuid
from collections.abc import Awaitable
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import cast

import redis.asyncio as aioredis
from sqlalchemy import delete

from app.core.clock import business_today, business_tz, load_business_tz
from app.core.config import settings
from app.core.policy import load_policy, needs_authorization
from app.core.problems import (
    conflict,
    forbidden,
    invalid_credentials,
    not_found,
    out_of_stock,
    validation_error,
)
from app.core.redis import get_redis
from app.db.uow import AsyncUnitOfWork
from app.models.despacho import Despacho, DespachoLinea
from app.models.lote import Lote
from app.models.movimiento_kardex import MovimientoKardex
from app.models.producto import Producto

# Compatibility target for the existing autouse fixture; clients come from core.redis.
_redis: aioredis.Redis | None = None


CART_TTL = settings.STOCK_LOCK_TTL_SEC
CART_KEY = "cart:{cart_id}:meta"
ITEMS_KEY = "cart:{cart_id}:items"
RESERVAS_KEY = "cart:{cart_id}:reservas"

# Allocate the whole line or nothing, including its Redis snapshot and TTLs.
RESERVE = """
if redis.call('EXISTS', KEYS[1]) == 0 then return 'expired' end
local item = cjson.decode(ARGV[2])
local lots = cjson.decode(ARGV[3])
local remaining = tonumber(ARGV[4])
local reserved = {}
local total = 0
for _, lot in ipairs(lots) do
    local key = 'reserva:lote:' .. lot.loteId
    local fields = redis.call('HGETALL', key)
    local available = lot.cantidad
    for i = 1, #fields, 2 do
        if redis.call('EXISTS', 'cart:' .. fields[i] .. ':meta') == 1 then
            available = available - tonumber(fields[i+1])
        end
    end
    local count = math.min(remaining, math.max(0, available))
    if item.unit == 'caja' then
        count = math.min(remaining, math.floor(math.max(0, available) / lot.unidadesPorCaja))
    end
    if item.manual then
        count = lot.solicitada
        if available < count then return 'stock' end
    end
    if count > 0 then
        local units = count
        if item.unit == 'caja' then units = count * lot.unidadesPorCaja end
        table.insert(reserved, {loteId=lot.loteId, cantidad=units,
            costoUnitario=lot.costoUnitario, unidadesPorCaja=lot.unidadesPorCaja,
            cantidadPresentacion=count, numeroFactura=lot.numeroFactura,
            fechaVencimiento=lot.fechaVencimiento, fechaIngreso=lot.fechaIngreso})
        remaining = remaining - count
        total = total + units
    end
    if remaining == 0 then break end
end
if remaining > 0 then return 'stock' end
for _, lot in ipairs(reserved) do
    redis.call('HINCRBY', 'reserva:lote:' .. lot.loteId, ARGV[1], lot.cantidad)
    redis.call('SADD', KEYS[3], lot.loteId)
end
item.lotes = reserved
item.cantidad = total
local encoded = cjson.encode(item)
redis.call('HSET', KEYS[2], item.lineId, encoded)
for _, key in ipairs(KEYS) do redis.call('EXPIRE', key, ARGV[5]) end
return encoded
"""

RELEASE = """
if ARGV[2] == '' then
    for _, lot in ipairs(redis.call('SMEMBERS', KEYS[3])) do
        redis.call('HDEL', 'reserva:lote:' .. lot, ARGV[1])
    end
    redis.call('DEL', unpack(KEYS))
else
    local raw = redis.call('HGET', KEYS[2], ARGV[2])
    if raw then
        for _, lot in ipairs(cjson.decode(raw).lotes) do
            local key = 'reserva:lote:' .. lot.loteId
            local left = redis.call('HINCRBY', key, ARGV[1], -lot.cantidad)
            if left <= 0 then
                redis.call('HDEL', key, ARGV[1])
                redis.call('SREM', KEYS[3], lot.loteId)
            end
        end
        redis.call('HDEL', KEYS[2], ARGV[2])
    end
    for _, key in ipairs(KEYS) do redis.call('EXPIRE', key, ARGV[3]) end
end
"""


def _lot_labels(lot: Lote | None) -> dict:
    return {
        "numeroFactura": lot.numero_factura if lot else None,
        "fechaVencimiento": lot.fecha_vencimiento.isoformat()
        if lot and lot.fecha_vencimiento
        else None,
        "fechaIngreso": lot.fecha_ingreso.isoformat() if lot else None,
    }


class DispatchService:
    def __init__(self, uow: AsyncUnitOfWork) -> None:
        self.uow = uow
        self.redis = get_redis()

    async def create_cart(self, usuario_id: uuid.UUID) -> dict:
        cart_id = str(uuid.uuid4())
        meta = {"usuarioId": str(usuario_id), "createdAt": datetime.now(UTC).isoformat()}
        await self.redis.setex(CART_KEY.format(cart_id=cart_id), CART_TTL, json.dumps(meta))
        return {"cartId": cart_id, "expiresIn": CART_TTL}

    async def get_cart(
        self, cart_id: str, usuario_id: uuid.UUID | None = None, usuario_role: str = "OPERATOR"
    ) -> dict:
        meta_raw = await self.redis.get(CART_KEY.format(cart_id=cart_id))
        if not meta_raw:
            raise not_found("Carrito")
        meta = json.loads(meta_raw)
        if (
            usuario_id is not None
            and usuario_role != "ADMIN"
            and meta["usuarioId"] != str(usuario_id)
        ):
            raise forbidden("El carrito pertenece a otro usuario.")
        items_raw = await cast(
            Awaitable[dict], self.redis.hgetall(ITEMS_KEY.format(cart_id=cart_id))
        )
        items = [json.loads(v) for v in items_raw.values()]
        # Redis snapshots created before lot labels remain readable.
        labels_by_id = {}
        for item in items:
            for lot in item["lotes"]:
                if not {"numeroFactura", "fechaVencimiento", "fechaIngreso"} <= lot.keys():
                    lot_id = lot["loteId"]
                    if lot_id not in labels_by_id:
                        row = await self.uow.lotes.find_by_id(uuid.UUID(lot_id))
                        labels_by_id[lot_id] = _lot_labels(row)
                    for key, value in labels_by_id[lot_id].items():
                        lot.setdefault(key, value)
        expires_at = await self._expires_at(cart_id)
        return {**meta, "cartId": cart_id, "items": items, "expiresAt": expires_at}

    async def _expires_at(self, cart_id: str) -> float:
        now = datetime.now(UTC).timestamp()
        ttl = await get_redis().ttl(CART_KEY.format(cart_id=cart_id))
        if ttl < 0:
            raise not_found("Carrito")
        return now + ttl

    async def add_item(
        self,
        cart_id: str,
        producto_id: uuid.UUID,
        cantidad: int,
        unit: str,
        usuario_id: uuid.UUID,
        usuario_role: str = "OPERATOR",
        lotes: list[dict] | None = None,
        permitir_vencido: bool = False,
    ) -> dict:
        await self.get_cart(cart_id, usuario_id, usuario_role)
        producto = await self._validate_request_item(producto_id, cantidad, unit)
        if permitir_vencido and usuario_role != "ADMIN":
            raise forbidden("Solo ADMIN puede permitir lotes vencidos.")
        today = business_today(await load_business_tz(self.uow.session))
        picks = lotes
        if picks is not None:
            if (
                not picks
                or unit != "unidad"
                or any(type(p["cantidad"]) is not int or p["cantidad"] < 1 for p in picks)
                or len({str(p["loteId"]) for p in picks}) != len(picks)
                or sum(p["cantidad"] for p in picks) != cantidad
            ):
                raise validation_error(
                    "Los lotes deben sumar la cantidad en unidades, sin duplicados."
                )
            rows = await self.uow.lotes.list_for_product(producto_id)
            by_id = {str(row.id): row for row in rows}
            selected_lots = []
            for pick in picks:
                row = by_id.get(str(pick["loteId"]))
                if (
                    not row
                    or not row.activo
                    or (
                        row.fecha_vencimiento
                        and row.fecha_vencimiento < today
                        and not permitir_vencido
                    )
                ):
                    raise validation_error("Lote inválido, inactivo o vencido para este producto.")
                selected_lots.append(row)
        else:
            selected_lots = await self.uow.lotes.list_active_for_product(producto_id, today=today)
        item = {
            "lineId": str(uuid.uuid4()),
            "productoId": str(producto_id),
            "productoNombre": producto.nombre,
            "manual": picks is not None,
            "permitirVencido": permitir_vencido,
            "cantidad": 0,
            "cantidadSolicitada": cantidad,
            "unit": unit,
            "expiresAt": datetime.now(UTC).timestamp() + CART_TTL,
        }
        candidates = [
            {
                "loteId": str(lote.id),
                **_lot_labels(lote),
                "cantidad": lote.cantidad_actual,
                "unidadesPorCaja": lote.unidades_por_caja,
                "costoUnitario": str(lote.costo_unitario),
            }
            for lote in selected_lots
        ]
        if picks is not None:
            for candidate, pick in zip(candidates, picks, strict=True):
                candidate["solicitada"] = pick["cantidad"]
        result = await cast(
            Awaitable[str],
            self.redis.eval(
                RESERVE,
                3,
                *self._cart_keys(cart_id),
                cart_id,
                json.dumps(item),
                json.dumps(candidates),
                str(cantidad),
                str(CART_TTL),
            ),
        )
        if result == "expired":
            raise not_found("Carrito")
        if result == "stock":
            raise out_of_stock("No hay stock disponible para la presentación solicitada.")
        return {**json.loads(result), "expiresAt": await self._expires_at(cart_id)}

    @staticmethod
    def _cart_keys(cart_id: str) -> list[str]:
        return [key.format(cart_id=cart_id) for key in (CART_KEY, ITEMS_KEY, RESERVAS_KEY)]

    async def remove_item(
        self,
        cart_id: str,
        line_id: str,
        usuario_id: uuid.UUID | None = None,
        usuario_role: str = "OPERATOR",
    ) -> None:
        await self.get_cart(cart_id, usuario_id, usuario_role)
        await cast(
            Awaitable[str],
            self.redis.eval(RELEASE, 3, *self._cart_keys(cart_id), cart_id, line_id, str(CART_TTL)),
        )

    async def delete_cart(
        self,
        cart_id: str,
        usuario_id: uuid.UUID | None = None,
        usuario_role: str = "OPERATOR",
    ) -> None:
        if usuario_id is not None:
            await self.get_cart(cart_id, usuario_id, usuario_role)
        await cast(
            Awaitable[str],
            self.redis.eval(RELEASE, 3, *self._cart_keys(cart_id), cart_id, "", str(CART_TTL)),
        )

    async def checkout(
        self,
        cart_id: str,
        usuario_id: uuid.UUID,
        usuario_role: str,
        destino: str = "",
        observaciones: str | None = None,
    ) -> dict:
        destino = destino.strip()
        if len(destino) > 160 or (observaciones is not None and len(observaciones) > 500):
            raise validation_error("Destino u observaciones demasiado largos.")
        cart = await self.get_cart(cart_id, usuario_id, usuario_role)
        items = cart.get("items", [])
        if not items:
            raise validation_error("El carrito está vacío.")

        total_unidades = sum(i["cantidad"] for i in items)
        total_costo = sum(
            (
                Decimal(lot["costoUnitario"]) * lot["cantidad"]
                for item in items
                for lot in item["lotes"]
            ),
            Decimal("0"),
        )

        policy = await load_policy(self.uow)
        today = business_today(business_tz(policy))
        # Take every stock lock before either request lines or dispatch lines add FKs.
        locked_lotes, touched_products = await self._lock_stock(items)
        if needs_authorization(usuario_role, "DESPACHO", total_unidades, total_costo, policy):
            usuario = await self.uow.usuarios.find_by_id(usuario_id)
            if not usuario or not usuario.activo:
                raise invalid_credentials(
                    "La sesión ya no corresponde a un usuario activo. Inicia sesión de nuevo."
                )
            # Snapshot first product for alert association
            first_product_id = items[0]["productoId"] if items else None
            productos_lista = ", ".join(i["productoNombre"] for i in items)
            nombre_op = getattr(usuario, "nombre", "Operador")
            payload = {
                "version": 2,
                "destino": destino,
                "observaciones": observaciones,
                "tipo": "DESPACHO",
                "cartId": cart_id,
                "usuarioId": str(usuario_id),
                "items": items,
                "productoNombre": productos_lista,
                "totalUnidades": total_unidades,
                "totalCosto": str(total_costo),
            }

            alerta = await self.uow.alertas.create_auth_alert(
                tipo="DESPACHO_PENDIENTE",
                severidad="INFO",
                detalle=(
                    f"Despacho pendiente: {total_unidades} uds. ({productos_lista}) — solicitado por {nombre_op}"
                )[:500],
                payload=payload,
                id_usuario_solicitante=usuario_id,
                id_producto=uuid.UUID(first_product_id) if first_product_id else None,
            )
            despacho = await self.uow.despachos.add(
                Despacho(
                    estado="PENDIENTE",
                    id_usuario=usuario_id,
                    destino=destino,
                    observaciones=observaciones,
                    total_unidades=total_unidades,
                    total_costo=total_costo,
                    id_alerta=alerta.id,
                ),
                items,
            )
            payload.update(despachoId=str(despacho.id), alertaId=str(alerta.id))
            await self.uow.solicitudes.link_dispatch(alerta.id, despacho.id)
            await self.uow.commit()
            # Release Redis locks — stock stays untouched until approved
            await self.delete_cart(cart_id)
            return {
                "despachoId": str(despacho.id),
                "numero": despacho.numero,
                "status": "PENDIENTE_AUTORIZACION",
                "totalUnidades": total_unidades,
                "totalCosto": str(total_costo),
                "requiresAuthorization": True,
                "alertaId": str(alerta.id),
                "solicitudId": str(alerta.id_solicitud),
            }

        despacho = await self.uow.despachos.add(
            Despacho(
                estado="PENDIENTE",
                id_usuario=usuario_id,
                destino=destino,
                observaciones=observaciones,
                total_unidades=total_unidades,
                total_costo=total_costo,
            ),
            items,
        )
        result = await self._execute_dispatch(
            despacho=despacho,
            items=items,
            usuario_id=usuario_id,
            approver_id=None,
            cart_id=cart_id,
            total_unidades=total_unidades,
            total_costo=total_costo,
            locked_lotes=locked_lotes,
            touched_products=touched_products,
            today=today,
        )
        await self.uow.commit()
        await self.delete_cart(cart_id)
        return result

    async def _validate_request_item(
        self, producto_id: uuid.UUID, cantidad: int, unit: str
    ) -> Producto:
        if type(cantidad) is not int or cantidad < 1 or unit not in {"unidad", "caja"}:
            raise validation_error("Cantidad o presentación inválida.")
        product = await self.uow.productos.find_by_id(producto_id)
        if not product or not product.activo:
            raise not_found("Producto")
        return product

    async def correction_payload(self, body: dict, usuario_id: uuid.UUID) -> dict:
        items = []
        for line in body["lineas"]:
            product = await self._validate_request_item(
                uuid.UUID(line["productoId"]), line["cantidad"], line["unit"]
            )
            items.append(
                {
                    "productoId": str(product.id),
                    "productoNombre": product.nombre,
                    "lineId": str(uuid.uuid4()),
                    "cantidad": line["cantidad"],
                    "cantidadSolicitada": line["cantidad"],
                    "unit": line["unit"],
                    "manual": False,
                    "lotes": [],
                }
            )
        payload = {
            "version": 2,
            "tipo": "DESPACHO",
            "usuarioId": str(usuario_id),
            "destino": body["destino"],
            "observaciones": body.get("observaciones"),
            "items": items,
        }
        today = business_today(business_tz(await load_policy(self.uow)))
        resolved, preview, _, _ = await self._resolve_payload(payload, today=today, lock=True)
        if not preview["ejecutable"]:
            raise out_of_stock("No hay stock disponible para la presentación solicitada.")
        # Persist intent, not allocations: approval resolves current FEFO again.
        for item, actual in zip(items, resolved, strict=True):
            item["cantidad"] = actual["cantidad"]
            cost = sum(
                (Decimal(lot["costoUnitario"]) * lot["cantidad"] for lot in actual["lotes"]),
                Decimal(0),
            )
            item["totalCosto"] = str(cost)
            item["costoUnitario"] = str(cost / item["cantidad"])
        payload.update(
            totalUnidades=sum(i["cantidad"] for i in items), totalCosto=preview["totalCosto"]
        )
        return payload

    async def _lock_stock(
        self, items: list[dict]
    ) -> tuple[dict[str, Lote], dict[uuid.UUID, Producto]]:
        locked_lotes = {}
        for lot_id in sorted({entry["loteId"] for item in items for entry in item["lotes"]}):
            lote = await self.uow.lotes.get_for_update(uuid.UUID(lot_id))
            if not lote:
                raise not_found("Lote")
            locked_lotes[lot_id] = lote
        product_ids = {uuid.UUID(item["productoId"]) for item in items}
        product_ids.update(lote.id_producto for lote in locked_lotes.values())
        touched_products = {}
        for product_id in sorted(product_ids):
            product = await self.uow.productos.get_for_update(product_id)
            if not product:
                raise not_found("Producto")
            touched_products[product_id] = product
        return locked_lotes, touched_products

    async def _resolve_payload(
        self, payload: dict, *, today: date, lock: bool = False
    ) -> tuple[list[dict], dict, dict[str, Lote], dict[uuid.UUID, Producto]]:
        """Resolve in base units; lot locks precede product locks on execution."""
        candidates = {}
        for product_id in sorted({item["productoId"] for item in payload["items"]}):
            candidates[product_id] = await self.uow.lotes.list_active_for_product(
                uuid.UUID(product_id), today=today
            )
        rows = {str(row.id): row for group in candidates.values() for row in group}
        for item in payload["items"]:
            for entry in item["lotes"]:
                lot_id = entry["loteId"]
                if lot_id not in rows:
                    row = await self.uow.lotes.find_by_id(uuid.UUID(lot_id))
                    if row:
                        rows[lot_id] = row
        if lock:
            for lot_id in sorted(rows):
                row = await self.uow.lotes.get_for_update(uuid.UUID(lot_id))
                if row:
                    rows[lot_id] = row
        products = {}
        for product_id in sorted(candidates):
            getter = self.uow.productos.get_for_update if lock else self.uow.productos.find_by_id
            product = await getter(uuid.UUID(product_id))
            products[product_id] = product
            if lock and (not product or not product.activo):
                raise validation_error("El producto ya no está activo.")
        available = {}
        for lot_id, row in rows.items():
            reserved = 0
            fields = await cast(Awaitable[dict], self.redis.hgetall(f"reserva:lote:{lot_id}"))
            for cart_id, units in fields.items():
                if cart_id == payload.get("cartId"):
                    continue
                if await self.redis.exists(CART_KEY.format(cart_id=cart_id)):
                    reserved += int(units)
            available[lot_id] = max(0, row.cantidad_actual - reserved)
        resolved, lines = [], []
        total = Decimal("0")
        for item in payload["items"]:
            product = products[item["productoId"]]
            original = [
                {**_lot_labels(rows.get(entry["loteId"])), **entry} for entry in item["lotes"]
            ]
            needed = item["cantidad"]
            boxes = not original and item.get("unit") == "caja"

            eligible_ids = {
                lot_id
                for lot_id, row in rows.items()
                if product
                and product.activo
                and row.activo
                and str(row.id_producto) == item["productoId"]
                and (row.fecha_vencimiento is None or row.fecha_vencimiento >= today)
            }
            covered = sum(entry["cantidad"] for entry in original) == needed and all(
                entry["loteId"] in eligible_ids and available[entry["loteId"]] >= entry["cantidad"]
                for entry in original
            )
            allocations = (
                [(entry["loteId"], entry["cantidad"]) for entry in original] if covered else []
            )
            if not covered:
                remaining = item["cantidadSolicitada"] if boxes else needed
                for candidate in candidates[item["productoId"]]:
                    lot_id = str(candidate.id)
                    pack = rows[lot_id].unidades_por_caja if boxes else 1
                    count = (
                        min(remaining, available[lot_id] // pack) * pack
                        if lot_id in eligible_ids
                        else 0
                    )
                    if count:
                        allocations.append((lot_id, count))
                        remaining -= count // pack
                    if remaining == 0:
                        break
                if boxes:
                    needed = sum(count for _, count in allocations)
            actual = []
            for lot_id, count in allocations:
                row = rows[lot_id]
                available[lot_id] -= count
                old: dict = next((entry for entry in original if entry["loteId"] == lot_id), {})
                actual.append(
                    {
                        "loteId": lot_id,
                        **_lot_labels(row),
                        "cantidad": count,
                        "costoUnitario": str(row.costo_unitario),
                        "unidadesPorCaja": row.unidades_por_caja,
                        "cantidadPresentacion": count // row.unidades_por_caja
                        if boxes
                        else (old.get("cantidadPresentacion", count) if covered else count),
                    }
                )
                total += row.costo_unitario * count
            short = remaining if boxes else needed - sum(entry["cantidad"] for entry in actual)
            changed = [(e["loteId"], e["cantidad"]) for e in original] != allocations
            resolved.append(
                {
                    **item,
                    "cantidad": needed,
                    "unit": item.get("unit", "unidad") if covered or boxes else "unidad",
                    "lotes": actual,
                }
            )
            lines.append(
                {
                    "lineId": item.get("lineId"),
                    "productoId": item["productoId"],
                    "productoNombre": item.get("productoNombre")
                    or (product.nombre if product else "Producto no disponible"),
                    "cantidad": needed,
                    "lotesOriginales": original,
                    "lotesActuales": actual,
                    "cambio": changed,
                    "faltante": short,
                }
            )
        return (
            resolved,
            {
                "lines": lines,
                "ejecutable": all(line["faltante"] == 0 for line in lines),
                "totalCosto": str(total),
            },
            rows,
            {product.id: product for product in products.values() if product is not None},
        )

    async def preview_payload(self, payload: dict) -> dict:
        """Re-resolve a pending dispatch without writing or reserving stock."""
        today = business_today(business_tz(await load_policy(self.uow)))
        _, preview, _, _ = await self._resolve_payload(payload, today=today)
        return preview

    async def execute_from_payload(
        self, payload: dict, approver_id: uuid.UUID, *, today: date | None = None
    ) -> dict:
        """Execute a previously stored pending dispatch payload."""
        if today is None:
            today = business_today(business_tz(await load_policy(self.uow)))
        despacho = await self.uow.despachos.for_payload(payload)
        if despacho is not None and despacho.estado != "PENDIENTE":
            raise conflict("Este despacho ya fue procesado.")
        # Includes all original and replacement lots, before replacing dispatch lines.
        items, preview, locked_lotes, touched_products = await self._resolve_payload(
            payload, today=today, lock=True
        )
        if not preview["ejecutable"]:
            shortages: dict[str, int] = {}
            for line in preview["lines"]:
                if line["faltante"]:
                    key = f"{line['productoNombre']} ({line['productoId']})"
                    shortages[key] = shortages.get(key, 0) + line["faltante"]
            raise out_of_stock(
                "Faltante por producto: "
                + "; ".join(f"{name}: {count} unidades" for name, count in shortages.items())
            )
        total_unidades = sum(item["cantidad"] for item in items)
        total_costo = Decimal(preview["totalCosto"])
        usuario_id = uuid.UUID(payload["usuarioId"])
        cart_id = payload.get("cartId", "approved")
        if despacho is None:
            despacho = await self.uow.despachos.add(
                Despacho(
                    estado="PENDIENTE",
                    id_usuario=usuario_id,
                    destino=payload.get("destino", ""),
                    observaciones=payload.get("observaciones"),
                    total_unidades=total_unidades,
                    total_costo=total_costo,
                    id_alerta=uuid.UUID(payload["alertaId"]) if payload.get("alertaId") else None,
                ),
                [],
            )
        if payload.get("alertaId"):
            await self.uow.solicitudes.link_dispatch(uuid.UUID(payload["alertaId"]), despacho.id)
        await self.uow.session.execute(
            delete(DespachoLinea).where(DespachoLinea.id_despacho == despacho.id)
        )
        despacho.total_unidades = total_unidades
        despacho.total_costo = total_costo
        despacho.destino = payload.get("destino", despacho.destino)
        despacho.observaciones = payload.get("observaciones", despacho.observaciones)
        await self.uow.despachos.add(despacho, items)
        return await self._execute_dispatch(
            despacho=despacho,
            items=items,
            usuario_id=usuario_id,
            approver_id=approver_id,
            cart_id=cart_id,
            total_unidades=total_unidades,
            total_costo=total_costo,
            locked_lotes=locked_lotes,
            touched_products=touched_products,
            today=today,
        )

    async def reject_from_payload(self, payload: dict, estado: str = "RECHAZADO") -> None:
        """Close the linked pending note inside the caller's transaction.

        ``estado`` mirrors why the request closed: RECHAZADO (an admin rejected it),
        CANCELADO (the requester cancelled it) or VENCIDO (it expired unattended).
        """
        despacho = await self.uow.despachos.for_payload(payload)
        if despacho is not None:
            if despacho.estado != "PENDIENTE":
                raise conflict("Este despacho ya fue procesado.")
            despacho.estado = estado
            await self.uow.session.flush()

    async def _execute_dispatch(
        self,
        *,
        despacho: Despacho,
        items: list[dict],
        usuario_id: uuid.UUID,
        approver_id: uuid.UUID | None,
        cart_id: str,
        total_unidades: int,
        total_costo: Decimal,
        locked_lotes: dict[str, Lote],
        touched_products: dict[uuid.UUID, Producto],
        today: date,
    ) -> dict:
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

        movimientos_ids: list[str] = []
        for lot_id in sorted({entry["loteId"] for item in items for entry in item["lotes"]}):
            lote = locked_lotes[lot_id]
            if not lote.activo:
                raise validation_error("El lote ya no está activo.")
        for producto in touched_products.values():
            if not producto.activo:
                raise validation_error("El producto ya no está activo.")
        for item in items:
            for lot_entry in item["lotes"]:
                lote = locked_lotes[lot_entry["loteId"]]
                qty = lot_entry["cantidad"]
                if lote.cantidad_actual < qty:
                    raise out_of_stock(
                        f"Lote {lote.id} tiene solo {lote.cantidad_actual} unidades. "
                        "El stock puede haber cambiado desde la solicitud."
                    )
                lote.cantidad_actual -= qty
                producto = touched_products[lote.id_producto]
                producto.stock_actual -= qty

                mov = MovimientoKardex(
                    id_despacho=despacho.id,
                    tipo="DESPACHO",
                    id_producto=lote.id_producto,
                    id_lote=lote.id,
                    id_usuario=movimiento_usuario_id,
                    id_usuario_autoriza=approver_id,
                    cantidad=-qty,
                    costo_unitario=lote.costo_unitario,
                    saldo_post_movimiento=producto.stock_actual,
                    referencia=cart_id,
                )
                await self.uow.kardex.append_movement(mov)
                movimientos_ids.append(str(mov.id))

        for producto in touched_products.values():
            if not producto.activo or producto.stock_actual > producto.stock_minimo:
                continue
            from app.repositories.producto_repo import stock_severity

            severidad = stock_severity(producto.stock_actual, producto.stock_minimo)
            await self.uow.alertas.upsert_for_day(
                producto_id=producto.id,
                tipo="STOCK_MINIMO",
                severidad=severidad,
                detalle=(
                    f"{producto.nombre}: stock actual {producto.stock_actual}, "
                    f"mínimo {producto.stock_minimo}."
                ),
                dia=today,
            )

        despacho.estado = "EJECUTADO"
        despacho.id_usuario_autoriza = approver_id
        despacho.fecha_ejecucion = datetime.now(UTC)
        await self.uow.session.flush()
        return {
            "despachoId": str(despacho.id),
            "numero": despacho.numero,
            "status": "DESPACHO",
            "totalUnidades": total_unidades,
            "totalCosto": str(total_costo),
            "movimientos": movimientos_ids,
            "requiresAuthorization": False,
        }
