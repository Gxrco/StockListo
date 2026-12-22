# CLAUDE.md

! NEVER add Claude Session in the commit

Guidance for Claude Code (claude.ai/code) when working in this repository.

> **Companion docs.** This file describes what exists **today** (last verified against
> the code on **2026-12-08**, after waves 15–16). If you find a discrepancy between this
> file and the code, the code wins — fix this file.
>
> | Doc | Role |
> |---|---|
> | `README.md` | How to run, configure and operate the system. Single source of truth for setup — do not duplicate its commands here. |
> | `FUTURE.md` | What is missing or broken, with a verdict per feature. |
> | `plan.md` | The execution board: isolated task cards with file ownership, so agents work in parallel without colliding. **If you were told to pick up a task, read `plan.md`, not this file's backlog.** |

# Project Overview

StockListo is a transactional inventory management app with Kardex tracking, lot-based
(batch) ingress and dispatch, system alerts, and role-based authorization. Monolithic
clean architecture, deployed with Docker Compose.

The product intent is **inventory control without hard blocks**: any authorized user can
register an entry or request an exit; when the user lacks permission to execute directly,
the operation becomes a **pending authorization request** that an ADMIN approves or
rejects — it is never silently refused.

## Stack

- **Backend**: FastAPI + SQLAlchemy 2 async + PostgreSQL 16 + Redis + Celery
- **Frontend**: React 18 + Vite + Tailwind CSS 4 + Radix UI + Zustand + TanStack Query
- **Infrastructure**: Docker Compose (two stacks), Nginx in production only

# Development Commands

`README.md` is the setup reference. What matters here is the shape of the two stacks,
because it changes how you verify a change.

```bash
alias dcl='docker compose -f infra/docker-compose.yml --env-file infra/.env'
alias dcp='docker compose -f infra/docker-compose.prod.yml --env-file infra/.env'

cp infra/.env.example infra/.env    # defaults work as-is for local
dcl up -d --build
```

Local: SPA on http://localhost:5173, API on http://localhost:8000,
`admin@stocklisto.dev` / `Admin1234!`.

## The two stacks

| | `docker-compose.yml` (local) | `docker-compose.prod.yml` |
|---|---|---|
| Frontend | Vite dev server + HMR, `:5173` | nginx serving the build, `:80` |
| Code | Partially bind-mounted (see below) | Baked into the image |
| Backend image | `Dockerfile` target `dev` | target `runtime`, non-root |
| Published ports | 5173, 8000, 5432, 6379 | only `HTTP_PORT` |
| Missing secrets | fall back to defaults | an empty `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `JWT_SECRET` or `BOOTSTRAP_ADMIN_PASSWORD` aborts the deploy (non-empty placeholders copied from `.env.example` are not detected) |

Both run a one-shot **`migrate`** service (`alembic upgrade head`) that `api`, `worker`
and `beat` wait on via `service_completed_successfully`. Never add `alembic upgrade head`
back into a service command — that reintroduces the race this design removed.

**What is mounted, and what is baked.** The backend containers mount `backend/app`,
`backend/alembic` and `backend/tests`, so edited tests are live for `dcl exec api pytest`.
`pyproject.toml` (dependencies **and** `[tool.*]` config) is baked — any change to it
needs `dcl up -d --build`. The frontend mounts the `src` and `public` directories plus
three single files, `index.html`, `vite.config.ts` and `tsconfig.json`; when git
rewrites one of those three (checkout, merge, pull) the container keeps the old inode and
Vite serves 500 `ENOENT /app/index.html` — `dcl restart web` re-binds them. The four backend services build
separate images, so `--build api` leaves `worker`, `beat` and `migrate` on the old image —
rebuild them all.

**There is no `frontend/dist` build step in local.** `npm run build` is only for the
production image. Editing `.tsx` hot-reloads; editing `app/**.py` reloads uvicorn.

`worker` and `beat` mount the code but do **not** auto-reload: after touching
`app/tasks/**`, run `dcl restart worker beat`.

## Verification

All green on a freshly rebuilt local stack (T-03 + T-15 merged):

```bash
dcl exec api ruff check .          # clean
dcl exec api mypy app              # clean (mypy 2.4)
dcl exec api pytest                # all pass
dcl exec api alembic current       # head

cd frontend && npm ci              # host node_modules may be from another branch
npm run typecheck && npm run lint && npm test && npm run build
```

Keep them green. A card that leaves any of these red is not done.

**At volume.** Seed `stocklisto_scale` (see Testing → Scale data), run a second API on it
(`dcl run -d --rm --no-deps --name stocklisto-api-scale -p 8001:8000 -e
RATE_LIMIT_ENABLED=false api sh -c 'export DATABASE_URL="${DATABASE_URL%/*}/stocklisto_scale";
export REDIS_URL="${REDIS_URL%/*}/3"; exec uvicorn app.main:app --host 0.0.0.0 --port
8000'`) and point the dev SPA at it from Playwright by fetching `/api/**` from `:8001`
and fulfilling the route (`route.continue` to another origin does not work).

**Toolchain.** Dev dependencies in `pyproject.toml` are bounded below the next major
(`mypy>=2.4,<3`, `ruff>=0.15.15,<1`, `pytest>=9.0.3,<10`, …). There is still no backend
lockfile, so a minor release can still surface new findings on a rebuild — fix them
forward, never by loosening config. The host `backend/.venv` holds older tools; trust the
container.

**pytest runs against an isolated database.** `conftest.py` resolves `TEST_DATABASE_URL`
(set by the local compose to `…/stocklisto_test`), or keeps `DATABASE_URL` when its name
already ends in `_test` (CI), or appends `_test`; it creates that database if missing and
runs `alembic upgrade head` on it before the session. Tests never touch the dev database,
never race the Celery worker, and start from an empty schema (plus whatever earlier tests
in the run committed through `two_sessions`, which cleans up after itself).

### CI is not running

**GitHub Actions is disabled at the repository level** (`gh api
repos/Gxrco/StockListo/actions/permissions` → `{"enabled": false}`). The workflow has
executed exactly once, on 2026-06-01, and failed. PRs merge with zero checks, and `main`
has no branch protection. Every "CI green" criterion in `plan.md` is unenforced until the
owner re-enables Actions — run the checks locally and paste the output. `ci.yml` itself is
correct (backend: ruff, mypy, alembic, pytest; frontend: typecheck, lint, test).

### Migrations

```bash
dcl run --rm migrate                                    # apply pending
dcl exec api alembic revision --autogenerate -m "desc"
dcl exec api alembic downgrade -1
```

Chain: `0001` → `0002` → `0003` (update_admin_email) → `0004_auth_alerts` →
`0005_system_config` → `0006_alert_resolution` → `0007_alert_lots` → `0008_despachos` →
`0009_devoluciones` → `0010_solicitudes` → `0011_autoaprobacion` → `0012_zona_horaria` → `0013_despacho_cierre` → `0014_prefijo_codigo` → `0015_sugerir_codigo`. Filenames and revision ids agree. Next free number is `0016`. `alembic/env.py` honours
an override URL (`ALEMBIC_DATABASE_URL` / a programmatically set `sqlalchemy.url`) so the
test harness can migrate the test database; the `migrate` service and CLI still use
`settings.DATABASE_URL`.

**Review every autogenerated migration by hand.** Index names declared in the models
(`index=True`) differ from the ones the migrations created (`ix_kardex_producto_fecha`,
`ix_alertas_estado`, a pg_trgm GIN index and a partial index exist only in migrations),
so autogenerate is expected to propose unrelated index drops/creates.

# Architecture

## Backend layout

```
backend/
├── app/
│   ├── api/v1/routers/  # HTTP layer — auth, users, categories, suppliers, products,
│   │                    # stock_ingress, dispatch_carts, dispatches (dead), kardex,
│   │                    # reports, alerts, config, health
│   ├── services/        # auth_service, ingress_service, dispatch_service
│   ├── repositories/    # SQLAlchemy async queries (Repository Pattern)
│   ├── models/          # Producto, Lote, MovimientoKardex, AlertaSistema, Categoria,
│   │                    # Proveedor, Usuario, RefreshToken, ConfiguracionSistema
│   ├── schemas/         # Pydantic DTOs — only auth, common, ingress, producto
│   ├── db/              # async session factory, AsyncUnitOfWork
│   ├── core/            # config, JWT + argon2, RFC 7807 problems, structlog
│   ├── tasks/           # Celery: low_stock, expiring_lots, cart_audit
│   └── main.py          # app factory, middleware, exception handlers
└── tests/               # pytest — conftest.py, api/, services/ (no __init__.py)
```

### Patterns actually in use

- **Unit of Work** (`db/uow.py`): one `AsyncSession` + all repositories, opened per
  request with `async with AsyncUnitOfWork() as uow`. **Services call `uow.commit()`**;
  routers mostly do not.
- **Repository Pattern**: routers build no SQL — queries live in `repositories/`. The
  sanctioned `text()` is the Kardex running-balance window in `kardex_repo`.
  `report_repo.ReportRepository` (not on the UoW; built from `uow.session` in
  `reports.py`) owns every report query.
- **Append-only Kardex**: `movimientos_kardex` is never updated or deleted. Corrections
  are new rows.
- **RFC 7807 problems**: errors raised in code go through `core/problems.py` helpers
  (`not_found`, `validation_error`, `out_of_stock`, `lock_conflict`, `forbidden`,
  `invalid_credentials`, `conflict`, `rate_limited`). Pydantic body-validation errors are
  converted too: `RequestValidationError` → `application/problem+json`,
  `type: "validation_error"`, `errors: [{field, message}]`.
- **Redis cart and reservations**: dispatch carts live only in Redis — `cart:{id}:meta`,
  `cart:{id}:items`, `cart:{id}:reservas`, all with TTL `STOCK_LOCK_TTL_SEC` (default
  900 s) refreshed on every write. Stock is reserved per lot in
  `reserva:lote:{lote_id}` (hash `cart_id → units`), atomically via a Lua script;
  available = `cantidad_actual − Σ` reservations of carts whose meta key still exists.
  The full schema is `plan.md` § "Shared contracts". Carts are owned: only their creator
  (or an ADMIN) can read, change or check them out. There is no cart table.

### Known deviations from the intended design

These are real; do not "document around" them. See `FUTURE.md` for the fixes.

None currently open at the architecture level — see `FUTURE.md` for feature gaps.

**Policy.** `configuracion_sistema` drives behaviour through `core/policy.py`:
`load_policy(uow)` (Redis-cached, invalidated on `PATCH /config`) and
`needs_authorization(role, operation, units, amount, policy)`. The Celery tasks honour
the alert toggles and window; ingress and dispatch use `needs_authorization` — see
Business flows. `alertasIngresoPendiente` / `alertasDespachoPendiente` are deliberately
unwired and **hidden from the UI** until email notifications exist; then they become "notify
on new request". The API fields and columns are kept.

Concurrency: every stock write locks all its rows **before inserting anything** that
references them — lots in id order, then products in id order, then dispatch lines (for
returns) — using `FOR NO KEY UPDATE` (`with_for_update(key_share=True)` in the repos'
locking getters). That mode still serialises concurrent stock writers but does not
conflict with the `FOR KEY SHARE` locks foreign-key checks take when rows referencing a
lot or product are inserted (`despacho_lineas`, `movimientos_kardex`, `solicitud_lineas`)
— plain `FOR UPDATE` deadlocked against them. Tests that pre-lock rows to simulate
contention must lock in the same order.

## Data model

- **Producto** — `codigo` (unique), `nombre` (pg_trgm GIN index, migration-only),
  `descripcion`, `unidad_base`, `stock_minimo`, `activo`, `stock_actual` and
  `costo_promedio_ponderado` (both materialized, written by services), `id_categoria`
  (required). No CHECK on `stock_actual >= 0`.
- **Lote** — one row per ingress. `cantidad_inicial`, `cantidad_actual`,
  `unidades_por_caja`, `costo_total`, `costo_unitario`, `fecha_vencimiento`,
  `fecha_ingreso` (FEFO tiebreak), `numero_factura`, `id_proveedor`, `descripcion`,
  `activo` (ADMIN toggles it from the lot panel; inactive lots leave FEFO). Quantities
  and costs are immutable after creation. Checks: `cantidad_inicial > 0` and
  `0 <= cantidad_actual <= cantidad_inicial`.
- **MovimientoKardex** — append-only. `tipo` ∈ `INGRESO | DESPACHO | AJUSTE |
  DEVOLUCION`. `id_usuario`, `id_usuario_autoriza`, signed `cantidad`,
  `saldo_post_movimiento` (product stock after the row), `referencia` (invoice for
  ingress, cart id for dispatch, adjustment id for `AJUSTE`, `DEV-<número>` for returns),
  nullable `id_lote`, nullable `id_despacho` (declared on the model).
- **AlertaSistema** — two concerns in one table:
  - *System alerts* (`STOCK_MINIMO`, `VENCIMIENTO`) — generated by Celery, deduped by the
    `uq_alerta_dia` unique constraint on `(id_producto, tipo, fecha_evaluacion_dia)`.
  - *Authorization requests* (`INGRESO_PENDIENTE`, `DESPACHO_PENDIENTE`,
    `AJUSTE_PENDIENTE` — one shared tuple, `alerta_repo` `auth_alert_types`) — the full
    inbox entry only: `id_solicitud` points at the request, whose rows (below) are the
    single source of truth; the alert's estado and resolution are mirrored from it in the
    same transaction. `id_producto` stays NULL so they escape the daily constraint.
    `payload_json` is legacy and read-only (only migration `0010` reads it).
  - `estado`: `PENDIENTE | DEVUELTA | APROBADA | RECHAZADA | CANCELADA | VENCIDA` for requests,
    `PENDIENTE | RESUELTA` for system alerts; plus `leida`, `severidad`
    (`INFO | WARNING | CRITICAL`), `detalle varchar(500)`.
  - Resolution: `id_usuario_resolutor`, `fecha_resolucion`, `motivo_resolucion`
    (migration `0006`), written atomically when a request is approved or rejected.
- **Despacho** (`despachos`, migration `0008`) — the dispatch note: `numero` (identity,
  unique), `estado` `EJECUTADO | PENDIENTE | RECHAZADO | CANCELADO | VENCIDO`, `id_usuario`,
  `id_usuario_autoriza`, `destino`, `observaciones`, `total_unidades`, `total_costo`,
  `id_alerta` (unique, links a queued note to its request), `created_at`,
  `fecha_ejecucion`. **DespachoLinea** (`despacho_lineas`): producto, lote, `cantidad`
  (units), `unidad_presentacion`, `cantidad_presentacion`, `costo_unitario`,
  `cantidad_devuelta` (migration `0009`, `0 ≤ devuelta ≤ cantidad`).
  `movimientos_kardex.id_despacho` links each `DESPACHO` row to its note.
- **Solicitud** (migration `0010`) — every authorization request, as rows:
  `solicitudes` (`numero` identity → "SOL-n", `tipo` `INGRESO | DESPACHO | AJUSTE |
  DEVOLUCION`, `estado`, requester, resolver + fecha + motivo, proveedor / factura /
  fecha_documento, links to `despachos` and to its inbox alert, `version_actual`,
  totals), `solicitud_versiones` (number, user, comment) and `solicitud_lineas` (per
  line and lot: producto, lote, signed base `cantidad`, presentation, packaging, costs,
  expiry, motivo, dispatch line). Migration `0010` converted every legacy JSON request
  losslessly (verified on real data: 37/37 with states, requesters and unit totals
  reconciled). Downgrading `0010` drops requests created after it. `autoaprobada`
  (migration `0011`) is set when an ADMIN approves their own request.
- **ConfiguracionSistema** — singleton, integer PK `id = 1` seeded by `0005`.
  `despacho_auth_umbral_monto` is `Numeric(14,2)`.
- **RefreshToken** — FK column is `usuario_id` (not `id_usuario`), `ON DELETE CASCADE`.

`tipo`, `estado`, `rol` and `severidad` are free strings everywhere — no CHECK, no enum.

## Business flows

### Ingress — `POST /api/v1/stock-ingress`

Input is `(cantidadCajas, unidadesPorCaja)` plus **exactly one** of `costoTotal` or
`costoUnitario`; the service derives the other. Stock is always stored in base units
(`cantidadCajas × unidadesPorCaja`).

The decision is `needs_authorization(role, "INGRESO", units, amount, policy)`: a
non-ADMIN queues when `requerirAuthIngresoOperador` is on (the default); ADMIN never
queues an ingress. `usuario_role` is a required argument.

- **Executes** → creates a `Lote`, appends an `INGRESO` Kardex row, recomputes the
  weighted average cost, bumps `stock_actual` (product row locked).
- **Queues** → no stock change. Creates an `INGRESO_PENDIENTE` alert whose
  rows hold the full request (see Solicitud). Response is
  `{"requiresAuthorization": true, "alertaId": ...}`.

**Batch (per invoice)** — `POST /api/v1/stock-ingress/batch` takes
`{header: {proveedorId, numeroFactura, fecha?}, lineas: [1..100 single-ingress lines]}`.
It executes all lines in one transaction (one bad line rolls back everything) or, if the
policy says so (decided once with summed units and amount), creates **one** request whose
payload is `{"version": 2, "tipo": "INGRESO_LOTE", usuarioId, header, lineas}`.
`execute_from_payload` replays v1 (single, version-less) and v2 payloads and re-validates
every line. The ingress dialog opens on the invoice (editable header, its products, total, send);
adding or editing a product is a screen of its own that returns to the invoice, or stays for the next
one with "Guardar y agregar otro". Closing asks before discarding. It can create a missing product
inline via `POST /products`.

### Dispatch — `POST /api/v1/dispatch-carts/{id}/checkout`

1. `POST /dispatch-carts` creates a Redis cart (the frontend does this on page mount).
2. `POST /dispatch-carts/{id}/items` (`{productId, cantidad >= 1, unit: "unidad"|"caja"}`)
   reserves the quantity across active, **non-expired** lots in **FEFO order**
   (`fecha_vencimiento ASC NULLS LAST, fecha_ingreso ASC`, from
   `lote_repo.list_active_for_product`). Boxes are converted **per lot** with that lot's
   own `unidades_por_caja`. The line records `cantidad` (total units),
   `cantidadSolicitada` + `unit` (what was asked for), and per lot `cantidad`,
   `unidadesPorCaja`, `cantidadPresentacion`, `costoUnitario`. Exceeding availability
   → `out_of_stock` (409). The user may instead pick lots: optional
   `lotes: [{loteId, cantidad}]` (base units, summing to `cantidad`, no repeats, same
   product, active, not expired unless `permitirVencido` — ADMIN only), reserved through
   the same atomic script after other carts' reservations. The dialog defaults to
   "FEFO automático" and warns when a manual pick skips an earlier-expiring lot.
3. Checkout decides with `needs_authorization(role, "DESPACHO", total_units,
   total_amount, policy)`: it queues when a non-ADMIN hits `requerirAuthDespacho`, **or**
   — for every role, ADMIN included — the cart reaches `despachoAuthUmbralUnidades` or
   `despachoAuthUmbralMonto` (inclusive, `Decimal`). Nothing stops an ADMIN from then
   approving their own request.
   - **Executes** → locks the lots, then the products (`FOR UPDATE`, id order), decrements
     them, appends one `DESPACHO` Kardex row per lot (negative `cantidad`), upserts
     `STOCK_MINIMO` alerts for touched products, releases the reservations.
   - **Queues** → creates a `DESPACHO_PENDIENTE` alert holding the cart snapshot
     (`detalle` truncated to fit 500 chars; the full request is in the solicitud rows) and
     deletes the cart. Stock is untouched until approval.

Legacy requests converted from JSON keep nullable presentation fields and still replay.

**Dispatch note.** Checkout takes `{destino, observaciones?}` (the drawer requires
destino) and always produces a `Despacho`: `EJECUTADO` with its lines and linked Kardex
rows when it executes; `PENDIENTE` linked to the request (`id_alerta`, payload v2 carries
`despachoId`) when it queues. Approval turns it `EJECUTADO` (with authorizer and
`fecha_ejecucion`) inside the approval transaction; rejection calls
`DispatchService.reject_from_payload` → `RECHAZADO`. Version-less payloads create their
note at approval. `GET /despachos` (ADMIN all, OPERATOR own, VIEWER 403) and
`GET /despachos/{id}`; `/despachos/:id` in the UI is a printable note.
`despachosMes` counts executed notes.

### Adjustments, write-offs and returns — `POST /api/v1/ajustes`, `/devoluciones`

Corrections are new Kardex rows, never edits (`services/adjustment_service.py`):
- **`AJUSTE`** — signed correction of one lot, kept within `0..cantidad_inicial`, with a
  mandatory motivo (`CONTEO | DANO | PERDIDA | VENCIMIENTO | OTRO`) and optional detalle.
  Negative adjustments keep the weighted average cost; positive ones re-enter at the
  lot's unit cost. Writing off an expired lot is an `AJUSTE` with motivo `VENCIMIENTO`
  taking it to 0 ("Dar de baja" in the lot panel).
- **`DEVOLUCION`** — units back from an executed dispatch note line into the lot they
  left, at that lot's cost, capped by `cantidad - cantidad_devuelta` (line, lot and
  product rows locked).
- ADMIN executes directly; OPERATOR creates an `AJUSTE_PENDIENTE` request (payload v2,
  `tipo` `AJUSTE` or `DEVOLUCION`) that follows the normal approve / reject / cancel /
  detail / expiry lifecycle; VIEWER cannot.

### Authorization — `POST /api/v1/alerts/{id}/approve|reject`

ADMIN-only, and **one transaction**. An ADMIN may approve a request they filed
themselves (e.g. one that crossed a threshold): the claim sets `solicitudes.autoaprobada`
and, in the same transaction, raises an unread `AUTOAPROBACION` system alert (WARNING,
"SOL-n autoaprobada por …") so every admin sees it. `autoaprobada` is exposed on alerts,
requests, dispatch notes and Kardex rows (a row is self-approved when `id_usuario ==
id_usuario_autoriza`) and shown as an amber chip. This alert is the hook for email
notifications when they are added.

1. `alerta_repo.claim_for_resolution` → a conditional `UPDATE solicitudes … WHERE estado = 'PENDIENTE'` (mirrored onto the alert) setting
   the new estado plus `id_usuario_resolutor`, `fecha_resolucion`, `motivo_resolucion`.
   If no row changed, the request was already resolved → `conflict` (409). This is what
   makes concurrent approvals execute exactly once.
2. Approve replays the request's latest version (rows) through `IngressService.execute_from_payload` /
   `DispatchService.execute_from_payload` (the approver lands in
   `id_usuario_autoriza`). The `_execute_*` methods never commit; the direct paths
   (`register`, `checkout`) commit for themselves.
3. The router commits once. Any failure rolls back the claim and the stock together.

Execution re-validates: an ingress whose `fecha_vencimiento` has passed since the request
fails with `validation_error`; a dispatch whose lots or product became inactive fails too.
Reject accepts an optional body `{"motivo": "…"}` (≤ 500 chars). Alert responses carry
`resolutorId`, `resolutorNombre`, `fechaResolucion`, `motivoResolucion`.

**Send back for correction.** `POST /alerts/{id}/return` (ADMIN, required `comentario`
≤ 500) claims `PENDIENTE → DEVUELTA` with the same conditional update (not a resolution:
no resolver/fecha), stores the event as a **negative-numbered, line-less row** in
`solicitud_versiones` (author + comment; `version_actual` unchanged) and takes the request
out of the admin inbox. The requester corrects with `POST /solicitudes/{id}/versiones`
(only them, only while `DEVUELTA`): ingress `{header, lineas}`, dispatch `{destino,
observaciones?, lineas: [{productoId, cantidad, unit}]}` (lots re-resolved at approval),
adjustment `{loteId, cantidad, motivo, detalle?}`, return `{despachoId, lineaId,
cantidad, motivo?}`, plus optional `comentario` — validated like a new request → version
N+1, `version_actual = N+1`, back to `PENDIENTE`, inbox alert re-opened. Approval always
executes `version_actual`. Expiry also closes `DEVUELTA` requests. UI: "Devolver para
corrección" in Alertas; "Corregir" in Mis solicitudes / Solicitudes opens the matching
editor prefilled (ingress dialog, `DispatchRequestEditor`, adjustment form); the
drawer timeline shows only what changed per version (`changelog.ts`: products added / removed,
units changed, typed fields changed, comment added — compared per product, because dispatch lots
are re-resolved on every version).

**Stale lots at approval.** `DispatchService.preview_payload(payload)` re-resolves a
dispatch request against current stock without writing (`lines[]` with
`lotesOriginales`, `lotesActuales`, `cambio`, `faltante`; `ejecutable`, `totalCosto`).
`execute_from_payload` validates the linked note's state and the products first
(`conflict` / `validation_error`), then keeps covered snapshots and re-runs FEFO for
lines whose lots were consumed or deactivated (ignoring the request's own cart
reservations); a real shortage raises `out_of_stock` with the per-product shortfall. The
note's lines record the lots actually used.

**Lifecycle.** `GET /alerts/{id}/detail` (ADMIN or the requester): normalized lines,
totals, requester, waiting time, lines that would go under minimum, and the preview.
`POST /alerts/{id}/cancel` — the requester, while `PENDIENTE` → `CANCELADA`.
The daily `request_expiry` task closes requests older than `REQUEST_EXPIRY_DAYS`
(default 7) as `VENCIDA` (resolver NULL, motivo "Vencida automáticamente"). Cancel and
expiry use the same conditional claim and turn a linked `PENDIENTE` dispatch note
`CANCELADO` / `VENCIDO` (only an admin rejection makes it `RECHAZADO`; migration `0013`
re-labelled the notes closed the old way). Resolved requests are archived and not counted as unread. Requests are
reviewed in **Solicitudes**: a request alert in Alertas only offers "Revisar solicitud",
which opens `/solicitudes?id=<solicitudId>`; that full-screen panel shows the detail and,
for an ADMIN on a `PENDIENTE` request, Aprobar (after the preview's changes), Rechazar
(reason required) and Devolver para corrección. Cancel and Corregir are there too, for the
requester. If the requester was deactivated meanwhile, the Kardex row is
attributed to the approver.

### Alerts — Celery Beat (`app/worker.py`)

| Task | Schedule | What it does |
|---|---|---|
| `low_stock.evaluate_low_stock` | every 300s | Skipped when `alertasStockActivas` is off. Upserts `STOCK_MINIMO` for low products (`stock_minimo > 0` and `stock_actual <= stock_minimo`); `CRITICAL` at ≤50% of minimum; resolves alerts for products no longer low. |
| `expiring_lots.evaluate_expiring_lots` | daily 06:00 UTC | Skipped when `alertasVencimientoActivas` is off. Upserts one `VENCIMIENTO` per lot expiring within `diasAnticipacionVencimiento` days; `CRITICAL` at ≤ `max(1, window // 4)` days, and for lots already expired. |
| `cart_audit.audit_expired_carts` | every 60s | Garbage-collects `reserva:lote:*` fields whose cart meta key has expired (atomic Lua check-and-delete). |
| `request_expiry` | daily 06:30 UTC | Closes `PENDIENTE` requests older than `REQUEST_EXPIRY_DAYS` as `VENCIDA`. |

Each task wrapper runs its coroutine with `asyncio.run()` and disposes the engine pool
and Redis connections in `finally` (`app.worker.run_task`), so no pooled connection
crosses event loops.

`POST /alerts/evaluate` (alias `/alerts/run-evaluation`) runs both evaluations inline in
the API process — the reliable way to trigger them by hand. `routers/alerts.py:149-150`
imports `expiring_lots._run` and `low_stock.run_low_stock_evaluation` **by name**; renaming
either breaks that endpoint.

Dedup (migration `0007`): one `STOCK_MINIMO` alert per product per day, one
`VENCIMIENTO` alert per **lot** per day (two partial unique indexes, because `id_lote`
is NULL for stock alerts). **Reading never resolves** a `STOCK_MINIMO`/`VENCIMIENTO` alert: it
stays active (`estado = PENDIENTE`, `leida = true`) until an evaluation finds the condition gone;
only `AUTOAPROBACION` notices close when read. A resolved alert re-opens unread if the condition
returns the same day, and a read alert **turns unread again when severity worsens**
(`INFO < WARNING < CRITICAL`), never at unchanged severity. Raising today's alert
resolves the same product/tipo/lot's alerts from earlier days, and alerts for products
or lots that no longer qualify are resolved — so a product low for ten days holds one
pending alert. Already-expired lots that are active and hold stock alert as `CRITICAL`
"vencido". "Low" has one definition (`producto_repo.low_stock_condition`, and `is_low_stock` for a
loaded product): active, `stock_minimo > 0` and `stock_actual <= stock_minimo`. A minimum of 0 means
"do not warn me", even with no stock; the inventory filter "Sin stock" still finds those products.
Both `STOCK_MINIMO` writers share one severity function. Authorization requests keep `id_producto = NULL` and never collide.

## Routes actually mounted

| Prefix | Endpoints | Guard |
|---|---|---|
| — | `GET /health`, `GET /api/v1/health` | public |
| `/api/v1/auth` | `POST /login`, `/refresh`, `/logout`; `GET /me` (adds `zonaHoraria`) | public; `/me` any role |
| `/api/v1/users` | `GET` takes `page`, `limit` (50, max 200), `search` (nombre/email), `rol`, `activo`, returns `meta.total`; CRUD (delete is soft); `rol` validated, duplicate email `conflict`, no self-demotion/deactivation, last active ADMIN protected; `PATCH` takes an optional `password` (≥ 10, not blank) that resets it and revokes all that user's refresh tokens | ADMIN |
| `/api/v1/categories`, `/suppliers` | `GET` (optional `search`, `limit`; default all active rows) | any role |
| | `POST`, `PATCH /{id}`, `DELETE /{id}` | ADMIN |
| `/api/v1/products` | `GET`, `GET /{id}`, `/{id}/stock`, `/{id}/lots` (`include=all` adds inactive/empty/expired lots with `estadoLote`) | any role |
| | `POST`, `PATCH /{id}` | **ADMIN + OPERATOR, executed directly, no queue**; changing `activo` is ADMIN-only; unknown category → 404 |
| | `PATCH /{id}/lots/{lote_id}` — metadata only (`fechaVencimiento`, `numeroFactura`, `descripcion`, `activo`); quantities/costs → 422; deactivating a lot with live reservations → `conflict` | ADMIN |
| | `DELETE /{id}` (soft, 409 if stock > 0) | ADMIN |
| `/api/v1/stock-ingress` | `POST`, `POST /batch` | ADMIN + OPERATOR |
| `/api/v1/despachos` | `GET` (filters estado, desde, hasta; paginated), `GET /{id}` (lines carry `cantidadDevuelta`, `cantidadRetornable`); both carry `solicitudId`, `solicitudReferencia` (null for direct dispatches) | ADMIN all, OPERATOR own |
| `/api/v1/ajustes` | `POST {loteId, cantidad (signed ≠ 0), motivo, detalle?}` | ADMIN executes, OPERATOR queues `AJUSTE_PENDIENTE`, VIEWER 403 |
| `/api/v1/devoluciones` | `POST {despachoId, lineaId, cantidad > 0, motivo?}` | same |
| `/api/v1/solicitudes` | `GET` (filters `tipo`, `estado`, `solicitante`, `proveedor`, `producto`, `factura`, `desde`, `hasta`; paginated), `GET /{id}` (header, versions, lines) | ADMIN all, OPERATOR own, VIEWER 403 |
| | `GET /export?format=csv\|xlsx` (same filters, every row) | ADMIN |
| | `POST /{id}/versiones` — corrected version of a `DEVUELTA` request | the requester |
| `/api/v1/dispatch-carts` | `POST`, `GET/DELETE /{id}`, `POST /{id}/items`, `DELETE /{id}/items/{line}`, `POST /{id}/checkout` | ADMIN + OPERATOR; cart owner or ADMIN only |
| `/api/v1/kardex` | `GET /products/{id}` (`limit` ≤ 200, `cursor`; `meta.nextCursor`), `GET /products/{id}/export?format=csv\|xlsx[&from&to][&columns=…]` (every row; `columns` picks from fecha, tipo, referencia, lote, usuario, autorizo, cantidad, saldo, costo — fecha/cantidad/saldo always, unknown → 422; signed `Cantidad`, Spanish headers, trailing Lote ID only with lote) | any role |
| `/api/v1/reports` | `GET /stock`, `/movements`, `/expiry`, `/valuation` (optional `limit`/`cursor`; defaults keep the old page sizes — 500, valuation 1,000 — but `meta.nextCursor` is **always** present, null when complete; valuation's `totalValuacion` is aggregated over the whole matching set, not the page), `/dashboard`, `GET /{report}/export?format=csv\|xlsx` (every row) | ADMIN |
| | `GET /my-dashboard` — low stock and expiring lots for everyone; today's movements and the caller's request counts and latest five for ADMIN/OPERATOR | any role |
| `/api/v1/alerts` | `GET /mine` — the caller's own requests, cursor-paginated | any role |
| | `GET /{id}/detail` | ADMIN or the requester |
| | `POST /{id}/return {comentario}` (send back for correction) | ADMIN |
| | `POST /{id}/cancel` | the requester, while pending |
| | `GET`, `POST /{id}/read`, `/mark-all-read`, `/{id}/approve`, `/{id}/reject`, `/evaluate`, `/run-evaluation` | ADMIN |
| `/api/v1/config` | `GET`, `PATCH` (incl. `zonaHoraria`, IANA-validated) | ADMIN |

`GET /alerts` filters: `status=unread` only, a single `tipo`, `severidad`, `archived`,
`limit ≤ 200`, `cursor` (keyset on `created_at desc, id desc`); `meta` carries
`unreadCount`, `total` (the filtered set) and `nextCursor`. Archived means resolved, not read. There is no `estado` filter
and no requester filter.

## Frontend layout

```
frontend/src/
├── main.tsx        providers: QueryClient, ToastProvider, Router
├── routes.tsx      every page lazy-loaded (lib/lazyPage, Suspense inside AppLayout);
│                   catch-all → "/"
├── routes/         RequireAuth, RequireRole
├── pages/          Login, Dashboard, Inventario, Ingreso, Despacho, Kardex,
│                   Alertas, Reportes, Usuarios, Configuracion, Despachos,
│                   DespachoDetalle (printable; Devoluciones table + side panel), Solicitudes (Mis solicitudes switch + full-screen
│                   review panel), KardexImprimir (printable report)
├── components/
│   ├── ingress/    IngressWizardDialog (the invoice is home; the product form is a
│   │               separate screen; inline product creation)
│   ├── solicitudes/ SolicitudDrawer, VersionTimeline, changelog (per-product changes between versions)
│   ├── inventory/  LotPanel (per-product lots; ADMIN edits metadata / (de)activates)
│   ├── dispatch/   ProductDispatchDialog, CartDrawer
│   ├── layout/     AppLayout (persistent sidebar ≥ lg; top bar + nav drawer < lg),
│   │               Sidebar, TopHeroCard
│   └── ui/         Button, Input, Modal, Select, StatusChip, Toast, ConfirmDialog,
│                   DataTable, EmptyState, Skeleton
├── stores/         authStore (localStorage `stocklisto-auth`), cartStore
│                   (sessionStorage `stocklisto-cart`), alertStore (memory)
├── lib/            api (auto-refresh on 401 + RFC 7807 parsing), formatters,
│                   queryClient, useDebouncedValue, utils(cn), useCursorList
│                   (meta.nextCursor → DataTable "Cargar más"), useRemoteOptions
│                   (fetchers for SearchSelect: products, users, …)
└── styles/globals.css
```

**Tables use `<DataTable>`** (`components/ui/DataTable.tsx`): typed columns
(`{id, header, cell(row), compare?, sortable?, priority?}`; local `compare` sorting is offered
only when every row is loaded — for partial lists pass `sort`/`onSortChange` and mark `sortable`
columns the server can order), skeleton loading, an error state with retry that is
visibly different from the empty state, decimal-aware sorting (`compareDecimal`), an
optional text filter, client or server pagination, or "Cargar más" mode (`hasMore`,
`onLoadMore`, `loadingMore`, `total`; the caller appends rows). **Below `md` it renders
one card per row** instead of the table: columns marked `priority: "primary"` /
`"secondary"` show on the card, the rest go under "Ver detalles"; with no priorities the
first column is primary, the next two secondary; `mobileCard(row)` replaces the card.
Remote pickers use `<SearchSelect>` (ARIA combobox, debounced `fetchPage(search, page) →
{items, total}`, "Cargar más", "N de M"). `<Modal onSubmit>` makes the whole modal a form
while keeping the body scrolling and the footer pinned. Inventario, Ingreso, Kardex and
Reportes, Dashboard, Usuarios, Despachos, Solicitudes and Despacho (Tabla view) use it. Kardex shows who
authorized each movement. Reportes downloads its exports from the backend; Kardex pages with "Cargar más"
over `meta.nextCursor`. Use
`<DataTable>`, `<EmptyState>`, `<Skeleton>`, `<Select>` and `<ConfirmDialog>` (title,
description, confirmLabel, cancelLabel, hideCancel, destructive, loading — focuses Cancel
first) for anything new. Since 2026-12-08 also: `<NumberField>` for integer quantities
(holds the raw text so the field can be emptied; emits `number | null`; **never for money** —
costs stay decimal-string `<Input inputMode="decimal">`), `<ExportMenu>` (one "Exportar"
button, formats inside), `<ActionMenu>` ("⋯" row actions), `<DateCell>` (day, full
date-time on hover/focus), `<SegmentedControl>` (Tabla/Tarjetas, Básico/Avanzado,
Automático/Manual), `<Switch>` (on/off, e.g. "Mis solicitudes"), `<InfoTip>`, `<ColumnPicker>` (Kardex "Columnas", stored in `localStorage`
`stocklisto-kardex-columns`, drives the print view `?cols=` and the export `columns`), and
`<SidePanel>` (right-anchored drawer with pinned footer — used to register a return from the
dispatch note's Devoluciones table; transactional side forms go there, never inline). Passing `required` to `Input`,
`Select`, `Textarea`, `SearchSelect` or `NumberField` draws the red asterisk; labels never
say "(opcional)" or "obligatorio". `SearchSelect` takes `emptyContent` for the no-results
state and selects on touch in WebKit.
Dialogs use `<ModalHeader>` with `<ModalTitle>` / `<ModalDescription>` and put actions in
`<ModalFooter>` as `<Button>` (outline for back/cancel, primary to confirm, destructive for
reject/cancel/deactivate); multi-line fields use `<Textarea>` (same look as `<Input>`, live
"n/500" counter with `maxLength`). `src/test/dialogConventions.test.ts` fails on a raw
`<button>` inside `ModalFooter`, a raw `Dialog.Title`/`Dialog.Description`, or a raw
`<textarea>` outside `components/ui`.
The only Radix packages are `react-dialog`, `react-tabs`, `react-dropdown-menu` and
`react-popover` (the last two since 2026-12-08, for `ActionMenu`/`ExportMenu`/`InfoTip`/
`DateCell`); unused dependencies were
removed (2026-11-14), so check `package.json` before importing one.

**Responsive and accessible.** Below `lg` (so tablets too) the sidebar becomes a top bar
whose menu button opens a focus-trapped drawer that closes on navigation; below `md`
tables become cards; no route scrolls horizontally at 375 or 768 px. On coarse pointers
(`pointer-coarse:` variant) shared buttons, inputs and pagination are ≥ 44 px, and form
text is 16 px below `md` so iOS does not zoom; desktop density is unchanged. Toasts keep
at most three and sit above the safe area. The app is installable (manifest, icons,
`theme-color`, iOS meta; no service worker). Interactive elements show a `focus-visible` ring
in the primary colour, icon-only buttons carry an `aria-label`, toasts sit in an
`aria-live="polite"` region, text on the accent green uses `--accent-foreground`, and
`--error` is red-600 (`0 72% 51%`) so white text on it reaches 4.8:1.
Keep new UI at WCAG AA (axe: no serious/critical findings).

The sidebar badge is `alertStore.unreadCount`, written only while Dashboard or Alertas is
mounted. Its source, `GET /alerts` `meta.unreadCount`, counts every unread pending alert,
authorization requests included.

### Design system

Tailwind v4, tokens in `styles/globals.css` in two forms:

- `@theme` — the **radius** tokens (`rounded-btn` / `rounded-card`), `--tracking-wide`
  and `--font-sans`.
- `:root` raw HSL channels (`--primary: 187 96% 20%`) — the brand/semantic colours go
  through these via `hsl(var(--primary))` (~150 occurrences in 19 files). Standard
  palette utilities (`Toast.tsx`) and literal HSL values (Dashboard chart) also exist.

- Primary `#025864` (dark teal) · Accent `#00D47E` (green) · Background token
  `hsl(210 18% 91%)` (the app shell actually paints `bg-white`; the grey shows on Login)
- `--radius-btn: 0.7rem`, `--radius-card: 0.9rem`
- Shared classes: `.app-card`, `.brand-panel-pattern`, `.screen-modal*`.
- `Modal` is a **full-screen** Radix Dialog that slides up, animated with hand-written
  keyframes in `globals.css` (kept deliberately for its easing; reduced-motion aware);
  its body scrolls and its padding shrinks on small screens.

**Motion** has two engines, on purpose. **GSAP** (`gsap` + `@gsap/react`, imported only through
`lib/motion.ts`, always behind `motionAllowed()`) drives what we sequence: page entrance
(`AppLayout` `PageEnter`), Dashboard KPI entrance, `<AnimatedNumber>` (integers
only, never money), `useBump` (cart badge) and `<SlidingIndicator>` (sidebar, tabs, segmented
controls). **CSS** drives Radix surfaces, because Radix only waits for CSS animations before
unmounting. Rules: animate transform/opacity and clear them at the end; never write
`{x && <Dialog open/>}` — the exit never plays; use `useDialogPresence(x)` and pass its `open`
and `key`; closing dialogs are `inert`; dropdown menus have no exit animation (it breaks focus
return). A global `prefers-reduced-motion` rule neutralises CSS motion.

**Page loading**: pages come from `lib/lazyPage.tsx` (preloaded on sidebar hover/focus and when
idle, by role). `<Suspense>` lives *inside* `AppLayout`, so the shell never unmounts. A new page
goes in that file's `pageRoutes` too. Navigation scrolls to top except on back/forward; pass
`preventScrollReset` when only search params change. Lists keep the previous rows while a filter
or page loads (`placeholderData`) with `<DataTable refreshing={isPlaceholderData}>`.

**Animations**: `tw-animate-css` (pinned 1.4.0) is `@import`ed in `globals.css` and
provides `animate-in/out`, `fade-*`, `slide-in-from-*`, `zoom-*`, `duration-*`. Combine
with the core `data-[state=open]:` / `data-[state=closed]:` variants on Radix
components — Radix keeps the element mounted while the exit animation runs. The cart
drawer and its overlay animate in and out. `Toast` is plain React state with an explicit
entering → visible (4 s) → leaving lifecycle so it can animate out. Use
`motion-reduce:animate-none` on new animations.

A dependency added to `frontend/package.json` needs `dcl up -d --build web`: the web
container installs `node_modules` at image build time.

### Roles in the UI

| Route | ADMIN | OPERATOR | VIEWER |
|---|---|---|---|
| `/` Dashboard | ✅ admin dashboard | ✅ scoped (stock, expiry, today's movements, own requests, quick actions) | ✅ stock and expiry only |
| `/inventario`, `/kardex` | ✅ | ✅ | ✅ |
| `/ingreso`, `/despacho`, `/solicitudes`, `/despachos`, `/despachos/:id` | ✅ | ✅ | ❌ |
| `/alertas`, `/reportes`, `/usuarios`, `/configuracion` | ✅ | ❌ | ❌ |

Inside open pages, controls follow the backend guards: Inventario hides create, edit and
ingress for VIEWER and deactivate / reactivate (filter "Inactivos", `status=inactive`) for
non-ADMIN; Ingreso shows the movement history to
ADMIN only and points operators to `/solicitudes` (`/mis-solicitudes` redirects to
`/solicitudes?vista=mias`; ADMIN uses the "Mis solicitudes" switch), where they follow their own
requests (`GET /alerts/mine`).

`RequireRole` reads the persisted Zustand store only — a UX guard, not a security
boundary. Authorization is enforced server-side by `require_role(...)`. `AppLayout`
re-reads `GET /auth/me` on mount and every 5 minutes: a role change updates the store (and
the guards), an inactive account is logged out.

**Show things when they are needed.** A screen opens with only what the next step requires; the rest
appears on demand and nothing becomes unreachable. Ingress opens on the invoice and its products;
"Agregar producto" shows only the picker, then the line fields once a product is chosen, the note
behind "Agregar nota"; "Ayuda" switches that quick form to a guided layout (same mounted fields). Kardex shows only the product picker until one is chosen. The dispatch
dialog lists lots on "Ver lotes" or in Manual, and offers boxes only when a lot has them. The request
panel omits empty fields and the history of a single version; Solicitudes omits columns with no data
and filter buttons with nothing to apply or clear. Row actions go in `<ActionMenu>`, which runs the
action after the menu closes (a dialog opened earlier freezes the page). `<SearchSelect
openOnFocus={false}>` keeps the list closed until a click, typing or an arrow key.

**Cart drawer** (`CartDrawer`): from `lg` it is up to 56rem wide with products on the left and destino,
observaciones, totals and checkout always visible on the right; below that, one scroll with a pinned
footer. Each line opens a lot table (lote, vencimiento, cantidad, costo) — never a sentence.

**Sidebar groups** follow the task: Dashboard, Operaciones, Seguimiento, Consultas, Administración;
a group with no page for the role is not rendered. No label is forced to uppercase anywhere (column
names, groups, field titles): write them in sentence case.

**One chip.** Every status, type or role label is a `<StatusChip>`; `ui/StatusChip.tsx` owns the
colours and the helpers (`stockStatusChip`, `activoChip`, `tipoMovimientoChip`, `rolChip`,
`autoaprobadaChip`). Green = fine/done, amber = needs attention, red = blocked/missing, grey =
closed/inactive; blue and violet only tell kinds apart. `dialogConventions.test.ts` rejects
hand-written tinted pills outside `components/ui`.

**Alertas is an inbox.** "Todas" asks for `status=unread` (tab "Pendientes"): a read stock or expiry
alert leaves it and stays, still active, under Stock or Vencimientos, where "Solo no leídas" lives.
Pending requests are never marked as read, so "Todas" always shows them.

**Row actions are visible buttons.** Dispatch notes offer "Ver nota" and, when linked, "Ver solicitud";
Solicitudes offers "Revisar". Use `<ButtonLink>` when a button navigates, not an underlined link.

**One frame per table.** `<DataTable>` draws its own card. Never wrap it in a padded one; inside a panel
or a flush card pass `embedded` so it drops its frame. Repeated row actions are short (`Devolver`, ghost
button with icon), and a row with nothing left to do shows a chip instead of a disabled button.

**Printed Kardex** (`KardexImprimir`) is a plain ledger: type and hairlines, no boxes, bands, zebra or
pills. Up to five columns print A4 portrait, more print landscape. On screen it sits in one full-width card that disappears on paper.
`referencia` is made readable when read (`kardex_repo._with_readable_reference`): "Nota #n" for dispatches
and returns, the reason for adjustments, the invoice for ingress; the stored value never changes.

**Product codes are proposed by the category.** `categorias.prefijo_codigo` ("INM", backfilled by `0014`
from existing codes) starts its codes; `GET /products/next-code?categoryId=` returns the one after the
highest number of that prefix over all products (inactive included, padding kept, gaps never reused, `001`
when none) and the latest five. `GET /products/check-code` and the create conflict ignore case and spaces;
`GET /products/similar?nombre=` finds close names (pg_trgm). All three are ADMIN + OPERATOR. The one
create form is `components/products/NewProductFields` (`useNewProduct`), used by Inventario and the ingress
dialog: it follows the suggestion until the user edits the code, and asks again after a 409. New categories
require a prefix in Configuración (suggested from the name by `lib/productCode.ts`, unique, never ending
in a digit; the API keeps it optional); changing it affects only future codes. `configuracion_sistema.sugerir_codigo` (migration `0015`, switch in
Configuración → Categorías, its own block above the list, default on) turns the suggestion off: `next-code` then returns `siguiente: null`
and the code is typed by hand, still checked. The last code used shows only with "Ayuda". `<FieldGroup>` and
`<HelpToggle>` are the shared quick / "Ayuda" layouts.

**Products already in the cart** look the same in Tabla and Tarjetas (`CartMark` in `Despacho.tsx`): a
grey plus that takes colour on hover, a filled check with the units once added, and a tinted row
(`DataTable` `rowClassName`) or outlined card. Clicking an added product adds more.
Cards show the code, the name over several lines (sizes and brands come last), stock and cost — no
placeholder picture. A zero average cost reads "Sin costo", never "Q 0.00".

**URL state and policy hints.** Inventario (`q`, `estado`, `pagina`, `lotes=<productId>` opens its
lots), Kardex (`/kardex/:id?from&to`), Despachos and Reportes (`reporte`) keep their filters in the
URL through `lib/useUrlFilters`. Solicitudes starts an ADMIN on "Pendiente" when any exist and shows
applied filters as removable chips. `/auth/me` carries `autorizaciones` (policy flags and
thresholds); `lib/authorization.needsAuthorization` mirrors the backend rule so ingress and dispatch
say beforehand that they will queue — keep both in step.

# Security

- **Roles**: ADMIN (everything), OPERATOR (ingress + dispatch, both queued for approval;
  **also creates and edits products directly**), VIEWER (read-only).
- **Auth**: JWT access (`JWT_ACCESS_TTL_MIN`, default 30 min) + refresh (7 days, jti
  stored hashed in `refresh_tokens`, rotated on use; reuse of a revoked token revokes the
  whole family). `get_current_user` re-reads the user from the DB on every request and
  rejects deactivated accounts.
- **Frontend refresh is single-flight** (`lib/api.ts`): concurrent 401s share one
  refresh promise and each request replays once — required, because the backend revokes
  the whole token family when a rotated refresh token is reused.
- **Logout** calls `POST /auth/logout` (best effort), then clears the auth, cart and alert
  stores and the React Query cache.
- **Passwords**: argon2id via `argon2-cffi`.
- **Rate limiting** (`core/rate_limit.py`): 300 requests/minute per client IP on every
  `/api/` path except health, enforced by our own `DefaultRateLimitMiddleware` (slowapi's
  middleware cannot see routes inside FastAPI 0.163's `_IncludedRouter`, so it is not
  used); `POST /auth/login` is additionally limited to 10/minute via the slowapi
  decorator. 429s are a `rate_limited` problem. Counters are in-process (per uvicorn
  worker). `RATE_LIMIT_ENABLED=false` disables enforcement. Locally every browser request
  arrives from the Vite container's IP, so all local users share one bucket. Prod uvicorn
  runs `--proxy-headers --forwarded-allow-ips '*'` (the api is internal-only), so the key
  is the client IP nginx forwards — leftmost `X-Forwarded-For`, which a client can forge.
- `API_DOCS_ENABLED` (default true) gates `/api/docs`, `/api/redoc`, `/api/openapi.json`;
  the prod compose sets it false, so they 404 there.
- **Public demo tunnel** (README "Exponerlo a internet con un túnel"): compose project
  `stocklisto-public`, `infra/.env.public` (port 8088) and a Cloudflare quick tunnel.
  Its account passwords live in `infra/.env.public-credentials` — both are covered by the
  `.env.*` ignore rule; never print or commit them.

# Conventions

- **Domain language is Spanish** (`producto`, `lote`, `despacho`, `cantidad`). Keep it —
  do not translate model or column names.
- **Wire format is camelCase**, Python is snake_case. Request/response DTOs extend
  `CamelModel`; several routers hand-build camelCase dicts instead. Prefer `CamelModel`
  for anything new. **Known exception:** `GET /kardex/products/{id}` returns raw
  snake_case DB rows and `Kardex.tsx` reads them that way. Its cursor is URL-safe base64
  of `[timestamp, id]`, and the running balance is computed over the whole ledger before
  paging, so every page's `saldo_calculado` is exact.
- **Every response is enveloped**: `{"data": ...}`, plus `{"meta": ...}` when paginated.
  **Known exceptions:** `/auth/login`, `/auth/refresh`, `/auth/me` and `/health` return
  bare objects, and the frontend depends on that.
- **Frontend errors**: catch `ApiError` and branch on `e.problem.type`, then
  `toast.error(e.problem.detail)`. Never surface a raw exception. In practice only
  CartDrawer, ProductDispatchDialog and Despacho branch on type; most pages duck-type
  `e?.problem?.detail` or show a generic toast, and almost no query renders its error
  state.
- **Dates**: the business time zone is a platform setting (`configuracion_sistema.zona_horaria`,
  default `America/Guatemala`). Backend: `core/clock.py` (`business_today`, `day_bounds`,
  `date_range`) — resolve the zone **once per operation** and pass `today`/`tz` down;
  repositories never read the config themselves. `desde/hasta` and Kardex/report `from/to`
  take plain `YYYY-MM-DD` as business days. Frontend: `formatDate`/`formatDateTime` render in
  the platform zone (`setDisplayTimeZone`, fed from `/auth/me`), `todayIso()` is the business
  date, and a bare `YYYY-MM-DD` is still a calendar date — never `new Date("2027-01-13")`.
  Lists show the day with `<DateCell>` (full date-time on hover/focus).
- **Export names**: every file download is `stocklisto_<recurso>[_<id>]_<AAAA-MM-DD>_<HHMMSS>.<ext>`
  in the business zone, built by `core/clock.export_filename` and sent in `Content-Disposition`;
  the frontend saves through `lib/download.ts`, which honours that header. Printable pages
  (Kardex, dispatch note) set `document.title` to the same pattern so "Guardar como PDF" names
  the file, and restore it on unmount.
- **Money is `Decimal`/`Numeric(14,4)` in Python and a string on the wire.** Do not let a
  cost become a JS `number`. `lib/formatters.ts` provides the tools: `currency(value)`
  formats a decimal string without a float, and `decimalAdd`, `decimalMul`,
  `decimalDiv(a, b, scale)` and `compareDecimal` (−1/0/1) do BigInt-based arithmetic on
  decimal strings. No frontend code converts money to a float any more; keep it that
  way.

# Testing

## Backend — pytest (`backend/tests/`)

452 tests (2026-12-12) in `api/` (one file per router area, RBAC matrix, list paging),
`services/` (ingress, dispatch, lot selection, approval, adjustments, lock order),
`repositories/`, `core/` (policy), `tasks/` (alert evaluations, expiry), `migrations/`
(the `0010` JSON → tables conversion) and `test_harness.py`. No markers, no skips.

**Scale data.** `python -m app.devtools.seed_scale --reset --database-url
…/stocklisto_scale` fills a database whose name must end in `_scale` with 5,000
products, 50,000 Kardex rows (10,000 on one product), 2,000 requests and 2,400 alerts.
It refuses any other database. Use it to check list endpoints and pages at volume.

`Solicitud.versiones` and `SolicitudVersion.lineas` are `lazy="raise"`: lists load only
what they show (return comments, current version), detail/replay paths go through
`solicitud_repo.get()` which eager-loads everything. Touching them on an object loaded
another way raises — load them explicitly.

Fixtures in `tests/conftest.py` — read this before writing a test:

| Fixture | What it is |
|---|---|
| `engine` | session-scoped async engine on `settings.DATABASE_URL` |
| `db_connection` | one connection, one outer transaction, rolled back at teardown |
| `session_factory` | monkeypatches `app.db.uow.async_session_factory` onto that connection with `join_transaction_mode="create_savepoint"` — a service's `uow.commit()` only releases a SAVEPOINT |
| `uow` | an `AsyncUnitOfWork` on that factory |
| `client` | `httpx.AsyncClient` over `ASGITransport(app)`; routers' own `AsyncUnitOfWork()` also land on the shared connection |
| `as_user(usuario)` | sets `app.dependency_overrides[get_current_user]` — no JWT involved |
| `admin_user`, `operator_user`, `viewer_user` | **one** committed user per role (not factories) |
| `reset_rate_limits` | **autouse**; resets the in-process limiter counters before and after each test (the limiter stays enforced) |
| `redis_client` | **autouse**; Redis db 15, flushed before/after; patched into both `app.core.redis` (the shared client) and `dispatch_service._redis` |
| `two_sessions` | two `AsyncUnitOfWork` factories on **separate connections with real commits**, for concurrency tests; teardown deletes every row inserted via the ORM. Do not modify pre-existing rows inside it |

Consequences:
- Call boundaries are exercised, but a `commit()` is a SAVEPOINT release, not a durable
  commit — proving what survives a failure after a real commit needs two real
  connections.
- `expire_on_commit=False` + `session.get()` means objects loaded through `uow` are stale
  after a `client` request changes the row — `await uow.session.refresh(obj)` before
  asserting.
- Concurrency (`FOR UPDATE`, double approval) can only be tested with `two_sessions`:
  the default fixtures put every session on one connection and one transaction.
- New code that needs Redis must use `app.core.redis.get_redis()`, which the autouse
  fixture isolates. A client built any other way writes to the real Redis db 0 (the
  Celery broker db locally).
- `client` uses `raise_app_exceptions=True`: a non-`Problem` exception raised in a route
  propagates out of `await client.post(...)` instead of returning 500.
- No `__init__.py` under `tests/`: test file basenames must be unique across directories.
- Celery task bodies must be tested by calling their async functions directly; the task
  wrappers call `asyncio.run()`, which cannot run inside the pytest loop.

## Frontend — vitest

`vitest.config.ts` (jsdom, `@` alias, setup file `src/test/setup.ts`), `eslint.config.js`
(flat config: `@eslint/js` + `typescript-eslint` recommended + `react-hooks/rules-of-hooks`
and `exhaustive-deps` only). Tests live next to the code as `*.test.ts(x)`. `npm test` is
`vitest run`; `npm run test:watch` for watch mode. Lint runs at **`--max-warnings 15`** —
the `no-explicit-any` baseline — so "lint passes" means "no errors and ≤ 15 warnings";
lower the ceiling when you remove `any`s. `vite.config.ts` is infra-owned; vitest config
stays in its own file.

Services take a `uow` in their constructor (`IngressService(uow)`), which is what makes
them testable without going through HTTP.

# Repository notes

- **Commits**: no AI attribution of any kind — no `Claude-Session:` trailer and no
  `Co-Authored-By:` line for Claude or Codex (see the top of this file). History was
  rewritten on 2026-11-14 to remove the ones that had slipped in.
- **Docs**: only `README.md`, `CLAUDE.md`, `FUTURE.md` and `plan.md` exist, each with a
  distinct job. `BACKEND.md`, `FRONTEND.md` and `DEV_SETUP.md` were deleted on
  2026-08-18. Do not resurrect them; extend the four that remain.
- `.gitignore` ignores `*.md` wholesale, with explicit `!` exceptions for those four.
  **A new doc needs its own exception or it will silently never be committed.**
- `.claude/` (local permissions, plus the `api-design` and `create-implementation-plan`
  skills) and `StockListo Wireframe.html` are gitignored and exist only on this machine.
- There is exactly one nginx config, `frontend/nginx.conf`, used only by the `runtime`
  target of `frontend/Dockerfile`. An empty, untracked `infra/nginx/default.conf/`
  directory is a Docker leftover from the old bind mount — safe to delete.
- `backend/.dockerignore` and `frontend/.dockerignore` are load-bearing: without them the
  build context drags in `backend/.venv` (285 MB of macOS binaries) and
  `frontend/node_modules`, whose darwin-native esbuild and rollup break inside the image.
- `frontend/package-lock.json` is the real lockfile and both CI and the Docker build
  depend on it via `npm ci`. There is no backend lockfile (dev tools are bounded ranges).
- `app/core/redis.py` is the one shared async Redis client; use it for anything new.
  (`dispatch_service._redis` survives only as a monkeypatch target for older tests.)
- Local compose mounts **directories only**. A single-file bind mount goes stale as soon
  as git rewrites the file (Docker keeps the old inode), which is why `pyproject.toml` is
  baked, not mounted.
- The host `frontend/node_modules` may have been installed from another branch; run
  `npm ci` before trusting a host `lint`/`test` result.
- `backend/alembic.ini` has a hardcoded `sqlalchemy.url` that nothing uses —
  `alembic/env.py` reads `settings.DATABASE_URL`.

# Common issues

- **Frontend changes not showing**: they should hot-reload. Check `dcl logs -f web`;
  the compose file already sets `VITE_USE_POLLING=1` because Docker Desktop does not
  deliver fsevents reliably. Last resort: `dcl restart web`.
- **Backend changes not showing**: `uvicorn --reload` only watches `/app`. A dependency
  change in `pyproject.toml` needs `dcl up -d --build`. Celery tasks need
  `dcl restart worker beat`.
- **No alerts appearing**: check the toggles in Configuración → Alertas (the tasks honour
  them), then `dcl logs worker`. `POST /api/v1/alerts/evaluate` runs the evaluation
  inline.
- **429 while testing locally**: all local traffic shares one rate-limit bucket (see
  Security). Wait a minute, or run the API with `RATE_LIMIT_ENABLED=false`.
- **Nothing starts**: check `dcl logs migrate`. If the migration fails, `api`, `worker`
  and `beat` never start — by design.
- **Prod fails with `… is required`**: `infra/.env` has that secret empty. Note the
  inverse: a prod deploy with the example's *placeholder* values starts fine — change all
  four by hand.
- **"El carrito expiró"**: the cart's TTL (`STOCK_LOCK_TTL_SEC`, refreshed on every add
  or remove) elapsed. `GET /dispatch-carts/{id}` and add-item return `expiresAt` (epoch
  seconds, from Redis `TTL`); the drawer shows one countdown driven by it, and at zero
  deletes the cart, recreates it and tells the user to re-add the products.
