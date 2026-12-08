"""Offline lock-order regressions; also runnable with unittest without DB fixtures."""

import uuid
from datetime import UTC, datetime
from decimal import Decimal
from types import SimpleNamespace
from unittest import IsolatedAsyncioTestCase
from unittest.mock import AsyncMock, MagicMock, patch

from sqlalchemy.dialects import postgresql

from app.core.policy import SystemPolicy
from app.repositories.despacho_repo import DespachoRepository
from app.repositories.lote_repo import LoteRepository
from app.repositories.producto_repo import ProductoRepository
from app.schemas.ajuste import AjusteCreate, DevolucionCreate
from app.schemas.ingress import StockIngressBatchCreate
from app.services.adjustment_service import AdjustmentService
from app.services.dispatch_service import DispatchService
from app.services.ingress_service import IngressService


class LockOrderTests(IsolatedAsyncioTestCase):
    def make_uow(self):
        events = []
        products = {
            uuid.UUID(int=i): SimpleNamespace(
                id=uuid.UUID(int=i),
                nombre=f"Product {i}",
                activo=True,
                stock_actual=20,
                stock_minimo=0,
                costo_promedio_ponderado=Decimal("2"),
            )
            for i in (1, 2)
        }
        lots = {
            uuid.UUID(int=i): SimpleNamespace(
                id=uuid.UUID(int=i),
                id_producto=uuid.UUID(int=i - 2),
                activo=True,
                cantidad_actual=10,
                cantidad_inicial=20,
                costo_unitario=Decimal("2"),
                unidades_por_caja=1,
                fecha_vencimiento=None,
                numero_factura=None,
                fecha_ingreso=datetime(2026, 1, 1, tzinfo=UTC),
            )
            for i in (3, 4)
        }
        note = SimpleNamespace(
            id=uuid.UUID(int=5), numero=1, estado="PENDIENTE", destino="Prueba", observaciones=None
        )
        line = SimpleNamespace(
            id=uuid.UUID(int=6),
            id_despacho=note.id,
            id_lote=uuid.UUID(int=3),
            cantidad=10,
            cantidad_devuelta=0,
        )

        def locker(kind, rows):
            async def lock(row_id):
                events.append((kind, row_id))
                return rows.get(row_id)

            return AsyncMock(side_effect=lock)

        async def write(*args, **kwargs):
            events.append(("write", None))
            if args and hasattr(args[0], "id"):
                row = args[0]
                if row.id is None:
                    row.id = uuid.uuid4()
                if hasattr(row, "numero"):
                    row.numero = 1
                return row
            return SimpleNamespace(id=uuid.uuid4(), id_solicitud=uuid.uuid4())

        async def candidates(product_id, *, today):
            return [lot for lot in lots.values() if lot.id_producto == product_id and lot.activo]

        uow = SimpleNamespace(
            productos=SimpleNamespace(
                get_for_update=locker("product", products),
                find_by_id=AsyncMock(side_effect=products.get),
            ),
            lotes=SimpleNamespace(
                get_for_update=locker("lot", lots),
                find_by_id=AsyncMock(side_effect=lots.get),
                list_active_for_product=AsyncMock(side_effect=candidates),
                add=AsyncMock(side_effect=write),
            ),
            despachos=SimpleNamespace(
                add=AsyncMock(side_effect=write),
                for_payload=AsyncMock(return_value=note),
                get=AsyncMock(return_value=note),
                line_for_update=locker("line", {line.id: line}),
            ),
            usuarios=SimpleNamespace(
                find_by_id=AsyncMock(return_value=SimpleNamespace(activo=True, nombre="User"))
            ),
            kardex=SimpleNamespace(append_movement=AsyncMock(side_effect=write)),
            alertas=SimpleNamespace(
                create_auth_alert=AsyncMock(side_effect=write), upsert_for_day=AsyncMock()
            ),
            solicitudes=SimpleNamespace(link_dispatch=AsyncMock(side_effect=write)),
            session=SimpleNamespace(
                execute=AsyncMock(side_effect=write),
                flush=AsyncMock(side_effect=write),
                get=AsyncMock(return_value=line),
            ),
            commit=AsyncMock(),
        )
        return uow, events, products, lots, note, line

    def items(self, lots):
        return [
            {
                "productoId": str(lot.id_producto),
                "productoNombre": "Product",
                "cantidad": 2,
                "unit": "unidad",
                "lotes": [{"loteId": str(lot.id), "cantidad": 2, "costoUnitario": "2"}],
            }
            for lot in reversed(list(lots.values()))
        ]

    def assert_locks_before_writes(self, events, expected):
        first_write = next(i for i, event in enumerate(events) if event[0] == "write")
        self.assertEqual(events[:first_write], expected)
        self.assertTrue(all(kind == "write" for kind, _ in events[first_write:]), events)

    async def test_checkout_locks_before_dispatch_or_request_inserts(self):
        for pending in (False, True):
            with self.subTest(pending=pending):
                uow, events, products, lots, _, _ = self.make_uow()
                with (
                    patch("app.services.dispatch_service.get_redis"),
                    patch(
                        "app.services.dispatch_service.load_policy",
                        new_callable=AsyncMock,
                        return_value=SystemPolicy(),
                    ) as loader,
                    patch(
                        "app.services.dispatch_service.needs_authorization", return_value=pending
                    ),
                ):
                    service = DispatchService(uow)
                    service.get_cart = AsyncMock(return_value={"items": self.items(lots)})
                    service.delete_cart = AsyncMock()
                    await service.checkout("cart", uuid.uuid4(), "OPERATOR" if pending else "ADMIN")
                    loader.assert_awaited_once_with(uow)
                self.assert_locks_before_writes(
                    events,
                    [("lot", key) for key in sorted(lots)]
                    + [("product", key) for key in sorted(products)],
                )

    async def test_approval_locks_stale_and_replacement_lots_before_writes(self):
        for existing_note in (False, True):
            with self.subTest(existing_note=existing_note):
                uow, events, products, lots, _, _ = self.make_uow()
                items = self.items(lots)
                stale = lots[uuid.UUID(int=3)]
                stale.activo = False
                replacement = SimpleNamespace(**vars(stale))
                replacement.id = uuid.UUID(int=7)
                replacement.activo = True
                lots[replacement.id] = replacement
                if not existing_note:
                    uow.despachos.for_payload.return_value = None
                with (
                    patch("app.services.dispatch_service.get_redis"),
                    patch(
                        "app.services.dispatch_service.load_policy",
                        new_callable=AsyncMock,
                        return_value=SystemPolicy(),
                    ) as loader,
                ):
                    service = DispatchService(uow)
                    service.redis = SimpleNamespace(hgetall=AsyncMock(return_value={}))
                    await service.execute_from_payload(
                        {
                            "items": items,
                            "usuarioId": str(uuid.uuid4()),
                            "alertaId": str(uuid.uuid4()),
                        },
                        uuid.uuid4(),
                    )
                    loader.assert_awaited_once_with(uow)
                self.assert_locks_before_writes(
                    events,
                    [("lot", key) for key in sorted(lots)]
                    + [("product", key) for key in sorted(products)],
                )
                self.assertEqual(stale.cantidad_actual, 10)
                self.assertEqual(replacement.cantidad_actual, 8)

    async def test_single_ingress_locks_before_stock_or_request_inserts(self):
        for mode in ("ADMIN", "OPERATOR", "replay"):
            with self.subTest(mode=mode):
                uow, events, products, _, _, _ = self.make_uow()
                product_id = min(products)
                service = IngressService(uow)
                with (
                    patch(
                        "app.services.ingress_service.load_policy",
                        new_callable=AsyncMock,
                        return_value=SystemPolicy(),
                    ),
                    patch(
                        "app.services.ingress_service.needs_authorization",
                        return_value=mode == "OPERATOR",
                    ),
                ):
                    if mode == "replay":
                        await service.execute_from_payload(
                            {
                                "productoId": str(product_id),
                                "usuarioId": str(uuid.uuid4()),
                                "cantidadCajas": 1,
                                "unidadesPorCaja": 1,
                                "costoUnitario": "2",
                            },
                            uuid.uuid4(),
                        )
                    else:
                        await service.register(
                            producto_id=product_id,
                            usuario_id=uuid.uuid4(),
                            usuario_role=mode,
                            proveedor_id=None,
                            cantidad_cajas=1,
                            unidades_por_caja=1,
                            costo_total=None,
                            costo_unitario=Decimal("2"),
                            fecha_vencimiento=None,
                            numero_factura=None,
                            descripcion=None,
                        )
                self.assert_locks_before_writes(events, [("product", product_id)])

    async def test_batch_ingress_locks_all_products_once_before_writes(self):
        for mode in ("ADMIN", "OPERATOR", "replay"):
            with self.subTest(mode=mode):
                uow, events, products, _, _, _ = self.make_uow()
                body = StockIngressBatchCreate.model_validate(
                    {
                        "header": {},
                        "lineas": [
                            {"productoId": str(key), "cantidadCajas": 1, "costoUnitario": "2"}
                            for key in [max(products), min(products), max(products)]
                        ],
                    }
                )
                service = IngressService(uow)
                with (
                    patch(
                        "app.services.ingress_service.load_policy",
                        new_callable=AsyncMock,
                        return_value=SystemPolicy(),
                    ),
                    patch(
                        "app.services.ingress_service.needs_authorization",
                        return_value=mode == "OPERATOR",
                    ),
                ):
                    if mode == "replay":
                        await service.execute_from_payload(
                            {
                                **body.model_dump(mode="json", by_alias=True),
                                "version": 2,
                                "tipo": "INGRESO_LOTE",
                                "usuarioId": str(uuid.uuid4()),
                            },
                            uuid.uuid4(),
                        )
                    else:
                        await service.register_batch(body, uuid.uuid4(), mode)
                self.assert_locks_before_writes(
                    events, [("product", key) for key in sorted(products)]
                )

    async def test_adjustment_and_return_lock_before_movement_or_request(self):
        for returning in (False, True):
            for mode in ("ADMIN", "OPERATOR", "replay"):
                with self.subTest(returning=returning, mode=mode):
                    uow, events, _, lots, note, line = self.make_uow()
                    note.estado = "EJECUTADO"
                    lot = lots[line.id_lote]
                    body = (
                        DevolucionCreate(despacho_id=note.id, linea_id=line.id, cantidad=1)
                        if returning
                        else AjusteCreate(lote_id=lot.id, cantidad=-1, motivo="DANO")
                    )
                    service = AdjustmentService(uow)
                    if mode == "replay":
                        await service.execute_from_payload(
                            {
                                **body.model_dump(mode="json", by_alias=True),
                                "version": 2,
                                "tipo": "DEVOLUCION" if returning else "AJUSTE",
                                "usuarioId": str(uuid.uuid4()),
                            },
                            uuid.uuid4(),
                        )
                    else:
                        await service.register(body, uuid.uuid4(), mode)
                    locks = [("lot", lot.id), ("product", lot.id_producto)]
                    if returning:
                        locks.append(("line", line.id))
                    self.assert_locks_before_writes(events, locks)

    async def test_lock_getters_compile_to_no_key_update(self):
        for repository, method, session_method in (
            (LoteRepository, "get_for_update", "execute"),
            (ProductoRepository, "get_for_update", "execute"),
            (DespachoRepository, "line_for_update", "scalar"),
        ):
            with self.subTest(repository=repository.__name__):
                session = SimpleNamespace(
                    execute=AsyncMock(return_value=MagicMock()), scalar=AsyncMock()
                )
                await getattr(repository(session), method)(uuid.uuid4())
                statement = getattr(session, session_method).call_args.args[0]
                sql = str(statement.compile(dialect=postgresql.dialect()))
                self.assertIn("FOR NO KEY UPDATE", sql)
