# CLAUDE.md

! NEVER add Claude Session in the commit

Guidance for Claude Code (claude.ai/code) when working in this repository.

> **Companion docs.** This file describes what exists **today** (last verified against
> the code on **2026-11-14**, `main` @ `f72f18a`). If you find a discrepancy between this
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
| Missing secrets | fall back to defaults | only empty `POSTGRES_PASSWORD` / `REDIS_PASSWORD` abort; `JWT_SECRET` and `BOOTSTRAP_ADMIN_PASSWORD` silently fall back to defaults |

Both run a one-shot **`migrate`** service (`alembic upgrade head`) that `api`, `worker`
and `beat` wait on via `service_completed_successfully`. Never add `alembic upgrade head`
back into a service command — that reintroduces the race this design removed.

**What is mounted, and what is baked.** Only `backend/app` and `backend/alembic` are
mounted into the backend containers (`infra/docker-compose.yml:34-35`). **`backend/tests/`
and `backend/pyproject.toml` are baked in by `COPY . .`** — after editing a test or a
`[tool.*]` section, run `dcl up -d --build api` before `dcl exec api pytest` / `mypy`, or
you are testing the old copy. The frontend mounts only `src`, `index.html`,
`vite.config.ts` and `tsconfig.json`. The four backend services build separate images, so
`--build api` leaves `worker`, `beat` and `migrate` on the old image.

**There is no `frontend/dist` build step in local.** `npm run build` is only for the
production image. Editing `.tsx` hot-reloads; editing `app/**.py` reloads uvicorn.

`worker` and `beat` mount the code but do **not** auto-reload: after touching
`app/tasks/**`, run `dcl restart worker beat`.

## Verification

Measured on 2026-11-14 against a freshly rebuilt local stack:

```bash
dcl exec api ruff check .          # clean
dcl exec api mypy app              # 8 errors — see "Dependency drift" below
dcl exec api pytest                # 18 passed (tests baked into the image!)
dcl exec api alembic current       # 0005_system_config (head)

cd frontend && npm ci              # host node_modules may be from another branch
npm run typecheck                  # passes
npm run lint                       # FAILS on main: no eslint.config.js
npm test -- --run                  # FAILS on main: no test files
```

The two frontend failures are fixed on the **unpushed** local branch
`task/T-03-frontend-test-harness` (see `plan.md` § T-03). Until it merges, report
before/after rather than claiming green.

**Dependency drift.** `pyproject.toml` declares dev tools with lower bounds only and
there is no backend lockfile. mypy is clean in the host `.venv` (mypy 2.1) but a rebuild
today pulls mypy 2.4 / redis-py 8 / SQLAlchemy 2.1 and reports 8 errors: five now-unused
`# type: ignore[misc]` on Redis hash calls in `dispatch_service.py`, and three
`date | None` errors in `tasks/expiring_lots.py:40,44` and `routers/reports.py:110`.
Fixing this is `plan.md` § T-15.

**pytest runs against the dev database.** Under `dcl exec api pytest`, `DATABASE_URL` is
the live dev DB `stocklisto`. Each test runs inside one outer transaction that is rolled
back, so nothing persists — but existing dev rows are visible, so assert relatively
(never "there are N products"). CI uses a separate migrated `stocklisto_test`.

### CI is not running

**GitHub Actions is disabled at the repository level** (`gh api
repos/Gxrco/StockListo/actions/permissions` → `{"enabled": false}`). The workflow has
executed exactly once, on 2026-06-01, and failed. PRs #1 and #2 merged with zero checks,
and `main` has no branch protection. Every "CI green" criterion in `plan.md` is
unenforced until someone re-enables Actions. `ci.yml` also has no `npm run lint` step.

### Migrations

```bash
dcl run --rm migrate                                    # apply pending
dcl exec api alembic revision --autogenerate -m "desc"
dcl exec api alembic downgrade -1
```

Chain: `0001` → `0002` → `0003` (update_admin_email) → `0004_auth_alerts` →
`0005_system_config`. Filenames and revision ids agree. Next free number is `0006`.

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
- **Repository Pattern**: no `text()` SQL in routers — the one sanctioned `text()` is the
  Kardex running-balance CTE in `kardex_repo.list_with_running_balance`. But some routers
  build `select()` directly on `uow.session` (`reports.py`, `dispatches.py`), as does
  `tasks/expiring_lots.py`. Do not add more; move them when you own the file.
- **Append-only Kardex**: `movimientos_kardex` is never updated or deleted. Corrections
  are new rows.
- **RFC 7807 problems**: errors raised in code go through `core/problems.py` helpers
  (`not_found`, `validation_error`, `out_of_stock`, `lock_conflict`, `forbidden`,
  `invalid_credentials`, `conflict`). **Exception:** there is no `RequestValidationError`
  handler, so Pydantic body-validation 422s use FastAPI's default `{"detail": [...]}`
  with no `type` — including the "exactly one of costoTotal/costoUnitario" rule.
- **Redis cart**: dispatch carts live only in Redis. `cart:{id}:meta` has a TTL of
  `STOCK_LOCK_TTL_SEC` (default 900 s) set at creation and never refreshed;
  **`cart:{id}:items` has no TTL at all** and is orphaned when the meta key expires.
  There is no cart table and no ownership check — any ADMIN/OPERATOR holding a cart id
  can read, change or check it out.

### Known deviations from the intended design

These are real; do not "document around" them. See `FUTURE.md` for the fixes.

- **Stock reservation is not mutually exclusive.** `LOCK_KEY` is
  `lock:lote:{lote_id}:cart:{cart_id}` (`dispatch_service.py:36`) — two different carts
  produce two different keys and both `SET NX` calls succeed. The only thing it does block
  is the **same cart adding the same product twice**, which fails with "reservado por otro
  usuario".
- **Stock writes are lost-update prone.** Both services read rows with `session.get()`,
  compute in Python and write absolute values (`lote.cantidad_actual -= qty`,
  `producto.stock_actual = …`). There is no `SELECT … FOR UPDATE`, no version column, and
  the DB `CHECK (cantidad_actual >= 0)` cannot catch it: two concurrent checkouts of a
  10-unit lot both write 0 and 20 units leave. Two concurrent ingresses of one product
  leave `stock_actual` and the weighted cost reflecting only the last writer.
- **Box→unit conversion uses the first lot's packaging** for the whole request
  (`dispatch_service.py:79-83`).
- **`configuracion_sistema` is write-only.** The table, `/api/v1/config` and the
  Configuración → Alertas / Autorizaciones UI persist nine settings that **no service or
  task reads**. `Settings.DISPATCH_AUTH_THRESHOLD_*` are unread too.
- **`api/v1/routers/dispatches.py` is dead code.** It looks for Kardex rows with
  `tipo="DESPACHO_PENDIENTE"`, which nothing writes. `GET /dispatches?status=pending`
  always returns `[]`; `POST /dispatches/{id}/authorize` always 404s. The Dashboard still
  polls it every 30 s (harmlessly — see Frontend).
- **Celery tasks fail intermittently.** Each task wraps its coroutine in `asyncio.run()`
  over the module-level async engine, so pooled asyncpg connections cross event loops:
  `RuntimeError: … attached to a different loop`. On 2026-11-14 the worker log showed 12
  of 25 `low_stock` runs failing. Stock alerts are generated unreliably.
- **Rate limiting is not enforced.** `main.py` builds a slowapi `Limiter` with
  `300/minute` and stores it on `app.state`, but never adds `SlowAPIMiddleware` and no
  route is decorated. `/auth/login` is unlimited.

## Data model

- **Producto** — `codigo` (unique), `nombre` (pg_trgm GIN index, migration-only),
  `descripcion`, `unidad_base`, `stock_minimo`, `activo`, `stock_actual` and
  `costo_promedio_ponderado` (both materialized, written by services), `id_categoria`
  (required). No CHECK on `stock_actual >= 0`.
- **Lote** — one row per ingress. `cantidad_inicial`, `cantidad_actual`,
  `unidades_por_caja`, `costo_total`, `costo_unitario`, `fecha_vencimiento`,
  `fecha_ingreso` (FEFO tiebreak), `numero_factura`, `id_proveedor`, `descripcion`,
  `activo` (never set to `False` by any code path). Checks: `cantidad_inicial > 0` and
  `0 <= cantidad_actual <= cantidad_inicial`.
- **MovimientoKardex** — append-only. `tipo` is `INGRESO` or `DESPACHO` (no `AJUSTE`
  writer exists). `id_usuario`, `id_usuario_autoriza`, signed `cantidad`,
  `saldo_post_movimiento`, `referencia` (invoice number for ingress, cart id for
  dispatch), nullable `id_lote`.
- **AlertaSistema** — two concerns in one table:
  - *System alerts* (`STOCK_MINIMO`, `VENCIMIENTO`) — generated by Celery, deduped by the
    `uq_alerta_dia` unique constraint on `(id_producto, tipo, fecha_evaluacion_dia)`.
  - *Authorization requests* (`INGRESO_PENDIENTE`, `DESPACHO_PENDIENTE`) — the full
    operation snapshot in `payload_json`, replayed on approval. The repository forces
    `id_producto = NULL` for these so they escape the daily constraint. The requester is a
    real column, `id_usuario_solicitante` (FK, unindexed).
  - `estado`: `PENDIENTE | APROBADA | RECHAZADA | RESUELTA`; plus `leida`, `severidad`
    (`INFO | WARNING | CRITICAL`), `detalle varchar(500)`.
  - **No resolver column, no resolution timestamp, no `updated_at`.** Who approved is
    only on the resulting Kardex rows; who rejected is recorded nowhere.
- **ConfiguracionSistema** — singleton, integer PK `id = 1` seeded by `0005`. Inert.
  `despacho_auth_umbral_monto` is `Numeric(14,2)`.
- **RefreshToken** — FK column is `usuario_id` (not `id_usuario`), `ON DELETE CASCADE`.

`tipo`, `estado`, `rol` and `severidad` are free strings everywhere — no CHECK, no enum.

## Business flows

### Ingress — `POST /api/v1/stock-ingress`

Input is `(cantidadCajas, unidadesPorCaja)` plus **exactly one** of `costoTotal` or
`costoUnitario`; the service derives the other. Stock is always stored in base units
(`cantidadCajas × unidadesPorCaja`).

- **ADMIN** → executes immediately: creates a `Lote`, appends an `INGRESO` Kardex row,
  recomputes the weighted average cost, bumps `stock_actual`.
- **Any other role** → no stock change. Creates an `INGRESO_PENDIENTE` alert whose
  `payload_json` is the full request. Response is
  `{"requiresAuthorization": true, "alertaId": ...}`.

The decision is a bare `usuario_role != "ADMIN"` (`ingress_service.py:52`), and
`register()` defaults `usuario_role` to `"ADMIN"`. One request = one product = one lot.

### Dispatch — `POST /api/v1/dispatch-carts/{id}/checkout`

1. `POST /dispatch-carts` creates a Redis cart (the frontend does this on page mount).
2. `POST /dispatch-carts/{id}/items` allocates the requested quantity across active lots
   in **FEFO order** (`fecha_vencimiento ASC NULLS LAST, fecha_ingreso ASC`, from
   `lote_repo.list_active_for_product`). Allocation is automatic; **already-expired lots
   are not filtered out and are allocated first**. `cantidad` is unbounded and any `unit`
   other than `"unidad"` is treated as boxes.
3. Checkout:
   - **ADMIN** → decrements each lot and the product, appends one `DESPACHO` Kardex row
     per lot (negative `cantidad`), upserts `STOCK_MINIMO` alerts for touched products.
   - **Other roles** → creates a `DESPACHO_PENDIENTE` alert holding the cart snapshot and
     deletes the cart. Stock is untouched until approval. `detalle` embeds every product
     name, so a large cart overflows `varchar(500)` and returns 500.

### Authorization — `POST /api/v1/alerts/{id}/approve|reject`

ADMIN-only. Approve reads `payload_json` and calls
`IngressService.execute_from_payload` or `DispatchService.execute_from_payload` with the
approver id (recorded in `id_usuario_autoriza`), then sets the alert to `APROBADA`.

Caveats, all open:
- The service commits *before* `set_estado` (`alerts.py:121-128`), so approval is two
  commits, not one atomic unit.
- The "already processed" guard is a plain read of `estado`; two concurrent approvals
  both pass it and both execute. A sequential second approval returns
  `validation_error` 422 "Esta alerta ya fue procesada.".
- The execution path re-validates nothing (expiry date, lot/product still active).
- A dispatch approval replays the lot ids snapshotted at request time; if they were
  consumed meanwhile it fails with `out_of_stock` and the alert stays `PENDIENTE`.
- Reject takes no reason and records no rejector.
- If the requester was deactivated meanwhile, the Kardex row is silently attributed to
  the approver.

### Alerts — Celery Beat (`app/worker.py`)

| Task | Schedule | What it does |
|---|---|---|
| `low_stock.evaluate_low_stock` | every 300s | Upserts `STOCK_MINIMO` for `stock_actual <= stock_minimo`; `CRITICAL` at ≤50% of minimum; resolves alerts for products no longer low. **Fails ~half its runs** (see deviations). |
| `expiring_lots.evaluate_expiring_lots` | daily 06:00 UTC | Upserts `VENCIMIENTO` for lots expiring within a **hardcoded 30 days**; `CRITICAL` at ≤7 days. Lots already expired are excluded; several lots of one product collapse into one alert (last writer wins). |
| `cart_audit.audit_expired_carts` | every 60s | Logs a line. Nothing else. |

`POST /alerts/evaluate` (alias `/alerts/run-evaluation`) runs both evaluations inline in
the API process — the reliable way to trigger them by hand. `routers/alerts.py:149-150`
imports `expiring_lots._run` and `low_stock.run_low_stock_evaluation` **by name**; renaming
either breaks that endpoint.

Dedup: `upsert_for_day` only updates a row that is still `PENDIENTE` and unread. Marking
an alert read sets `leida=True` **and** `estado="RESUELTA"`, so the product gets no
further alert that day even if it worsens. Earlier days' alerts are never closed, so a
product low for ten days holds ten pending alerts.

## Routes actually mounted

| Prefix | Endpoints | Guard |
|---|---|---|
| — | `GET /health`, `GET /api/v1/health` | public |
| `/api/v1/auth` | `POST /login`, `/refresh`, `/logout`; `GET /me` | public; `/me` any role |
| `/api/v1/users` | CRUD (delete is soft) | ADMIN |
| `/api/v1/categories`, `/suppliers` | `GET` | any role |
| | `POST`, `PATCH /{id}`, `DELETE /{id}` | ADMIN |
| `/api/v1/products` | `GET`, `GET /{id}`, `/{id}/stock`, `/{id}/lots` | any role |
| | `POST`, `PATCH /{id}` | **ADMIN + OPERATOR, executed directly, no queue** |
| | `DELETE /{id}` (soft, 409 if stock > 0) | ADMIN |
| `/api/v1/stock-ingress` | `POST` | ADMIN + OPERATOR |
| `/api/v1/dispatch-carts` | `POST`, `GET/DELETE /{id}`, `POST /{id}/items`, `DELETE /{id}/items/{line}`, `POST /{id}/checkout` | ADMIN + OPERATOR |
| `/api/v1/dispatches` | dead (see deviations) | ADMIN + OPERATOR / ADMIN |
| `/api/v1/kardex` | `GET /products/{id}` | any role |
| `/api/v1/reports` | `GET /stock`, `/movements`, `/expiry`, `/valuation`, `/dashboard` | ADMIN |
| `/api/v1/alerts` | `GET`, `POST /{id}/read`, `/mark-all-read`, `/{id}/approve`, `/{id}/reject`, `/evaluate`, `/run-evaluation` | ADMIN |
| `/api/v1/config` | `GET`, `PATCH` | ADMIN |

`GET /alerts` filters: `status=unread` only, a single `tipo`, `archived`, `limit ≤ 200`.
There is no `estado` filter and no requester filter.

## Frontend layout

```
frontend/src/
├── main.tsx        providers: QueryClient, ToastProvider, Router
├── routes.tsx      the ten routes + catch-all → "/"
├── routes/         RequireAuth, RequireRole
├── pages/          Login, Dashboard, Inventario, Ingreso, Despacho, Kardex,
│                   Alertas, Reportes, Usuarios, Configuracion
├── components/
│   ├── ingress/    IngressWizardDialog (4 steps: producto → lote → costos → confirmar)
│   ├── dispatch/   ProductDispatchDialog, CartDrawer
│   ├── layout/     AppLayout, Sidebar, TopHeroCard
│   └── ui/         Button, Input, Modal, Select (unused), StatusChip, Toast
├── stores/         authStore (localStorage `stocklisto-auth`), cartStore
│                   (sessionStorage `stocklisto-cart`), alertStore (memory)
├── lib/            api (auto-refresh on 401 + RFC 7807 parsing), formatters,
│                   queryClient, useDebouncedValue, utils(cn)
└── styles/globals.css
```

Nine hand-rolled `<table>`s across six pages: Dashboard, Ingreso, Inventario, Kardex,
Reportes (×4) and Usuarios. Only `react-dialog` and `react-tabs` of the installed Radix
packages are imported; ten others plus `class-variance-authority` and `date-fns` are
unused.

The sidebar badge is `alertStore.unreadCount`, written only while Dashboard or Alertas is
mounted. Its source, `GET /alerts` `meta.unreadCount`, already counts unread pending
authorization requests — so the `+ pendingDispatches.length` term on `Dashboard.tsx:113`
adds a dead endpoint's always-zero result to a number that is already correct.

### Design system

Tailwind v4, tokens in `styles/globals.css` in two forms:

- `@theme` — the **radius** tokens are live (`rounded-btn` / `rounded-card`, 100+ uses)
  and `--tracking-wide` overrides `tracking-wide`. The eight `--color-*` tokens are
  unused, and `--font-family-sans` is in the wrong namespace for v4 (`--font-sans`).
- `:root` raw HSL channels (`--primary: 187 96% 20%`) — the brand/semantic colours go
  through these via `hsl(var(--primary))` (~150 occurrences in 19 files). Standard
  palette utilities (`Toast.tsx`) and literal HSL values (Dashboard chart) also exist.

- Primary `#025864` (dark teal) · Accent `#00D47E` (green) · Background token
  `hsl(210 18% 91%)` (the app shell actually paints `bg-white`; the grey shows on Login)
- `--radius-btn: 0.7rem`, `--radius-card: 0.9rem`
- Shared classes: `.app-card`, `.brand-panel-pattern`, `.screen-modal*`. `.app-control`
  is defined and used nowhere.
- `Modal` is a **full-screen** Radix Dialog that slides up, animated with hand-written
  keyframes in `globals.css`.

**No animation utility library is installed.** The `data-[state=open]:` variant is core
Tailwind and works (it is load-bearing as `data-[state=active]:` on tabs). What is inert
is the utility names: `animate-in`, `animate-out`, `slide-in-from-right(-4)`,
`slide-out-to-right` in `CartDrawer.tsx:162` and `Toast.tsx:42`. `animate-pulse` /
`animate-spin` work. Toast is plain React state + `setTimeout`, not Radix, and has no
exit phase.

### Roles in the UI

| Route | ADMIN | OPERATOR | VIEWER |
|---|---|---|---|
| `/` Dashboard | ✅ | redirected to `/inventario` | redirected |
| `/inventario`, `/kardex` | ✅ | ✅ | ✅ |
| `/ingreso`, `/despacho` | ✅ | ✅ | ❌ |
| `/alertas`, `/reportes`, `/usuarios`, `/configuracion` | ✅ | ❌ | ❌ |

Gaps inside open pages:
- `Inventario` renders "Nuevo producto", "Ingreso", edit and deactivate for every role.
  A VIEWER can run the whole ingress wizard from there and gets 403 at the end.
- `Ingreso` (open to OPERATOR) calls the ADMIN-only `/reports/movements`, so an operator
  always sees an empty history.
- Because `/alerts` and `/reports/*` are ADMIN-only, an OPERATOR has **no way to see the
  status of a request they submitted**.

`RequireRole` reads the persisted Zustand store only — a UX guard, not a security
boundary. Authorization is enforced server-side by `require_role(...)`. The UI never
calls `GET /auth/me`, so a role change shows only after re-login.

# Security

- **Roles**: ADMIN (everything), OPERATOR (ingress + dispatch, both queued for approval;
  **also creates and edits products directly**), VIEWER (read-only).
- **Auth**: JWT access (`JWT_ACCESS_TTL_MIN`, default 30 min) + refresh (7 days, jti
  stored hashed in `refresh_tokens`, rotated on use; reuse of a revoked token revokes the
  whole family). `get_current_user` re-reads the user from the DB on every request and
  rejects deactivated accounts.
- **Frontend refresh is not single-flight** (`lib/api.ts:112-115`): with several requests
  in flight when the access token expires, the second refresh reuses the rotated token,
  the backend revokes the family, and the user is logged out.
- **Logout is local only**: `POST /auth/logout` is never called (the refresh token stays
  valid 7 days), and `cartStore` and the query cache are not cleared.
- **Passwords**: argon2id via `argon2-cffi`.
- **Rate limiting**: **not enforced** (see deviations).
- Swagger / ReDoc are exposed in production under `/api/docs`.

# Conventions

- **Domain language is Spanish** (`producto`, `lote`, `despacho`, `cantidad`). Keep it —
  do not translate model or column names.
- **Wire format is camelCase**, Python is snake_case. Request/response DTOs extend
  `CamelModel`; several routers hand-build camelCase dicts instead. Prefer `CamelModel`
  for anything new. **Known exception:** `GET /kardex/products/{id}` returns raw
  snake_case DB rows and `Kardex.tsx` reads them that way.
- **Every response is enveloped**: `{"data": ...}`, plus `{"meta": ...}` when paginated.
  **Known exceptions:** `/auth/login`, `/auth/refresh`, `/auth/me` and `/health` return
  bare objects, and the frontend depends on that.
- **Frontend errors**: catch `ApiError` and branch on `e.problem.type`, then
  `toast.error(e.problem.detail)`. Never surface a raw exception. In practice only
  CartDrawer, ProductDispatchDialog and Despacho branch on type; most pages duck-type
  `e?.problem?.detail` or show a generic toast, and almost no query renders its error
  state.
- **Money is `Decimal`/`Numeric(14,4)` in Python and a string on the wire.** Do not let a
  cost become a JS `number` before formatting. This holds server → client; it is violated
  client-side today: `currency()` itself calls `parseFloat`, CartDrawer and
  ProductDispatchDialog do float arithmetic on costs, and the ingress wizard posts costs
  as JSON numbers. New code must not add to that list.

# Testing

## Backend — pytest (`backend/tests/`)

18 tests: `api/test_health.py` (2), `api/test_rbac.py` (12 — one endpoint per router
prefix × three roles, plus one unauthenticated 401), `services/test_ingress_service.py`
(4 — cost derivation both ways, weighted average, operator path queues). No markers, no
skips. Coverage 60%; tasks, `dispatch_service` (23%) and `auth_service` (22%) are
essentially untested.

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
| `redis_client` | opt-in; Redis db 15, flushed before/after; patches **only** `dispatch_service._redis` |

Consequences:
- Call boundaries are exercised, but a `commit()` is a SAVEPOINT release, not a durable
  commit — proving what survives a failure after a real commit needs two real
  connections.
- `expire_on_commit=False` + `session.get()` means objects loaded through `uow` are stale
  after a `client` request changes the row — `await uow.session.refresh(obj)` before
  asserting.
- **A two-session concurrency test is impossible with these fixtures**: every session
  shares one connection and one transaction, so `FOR UPDATE` cannot block. It needs a
  separate fixture with two real connections and real commits plus explicit cleanup —
  `plan.md` § T-15 builds it.
- `client` does not depend on `redis_client`; tests that create carts without it write to
  the real Redis db from `REDIS_URL` (db 0 locally — the Celery broker db).
- `client` uses `raise_app_exceptions=True`: a non-`Problem` exception raised in a route
  propagates out of `await client.post(...)` instead of returning 500.
- No `__init__.py` under `tests/`: test file basenames must be unique across directories.
- Celery task bodies must be tested by calling their async functions directly; the task
  wrappers call `asyncio.run()`, which cannot run inside the pytest loop.

## Frontend — vitest

Nothing on `main`. The local branch `task/T-03-frontend-test-harness` adds
`vitest.config.ts` (jsdom, `@` alias, setup file), `eslint.config.js` (flat config:
`@eslint/js` + `typescript-eslint` recommended + `react-hooks/rules-of-hooks` and
`exhaustive-deps` only) and 13 tests (`lib/api.test.ts`, `lib/formatters.test.ts`,
`components/ui/Button.test.tsx`). Lint runs at **`--max-warnings 85`** — the current
`no-explicit-any` baseline — so "lint passes" means "no errors and ≤ 85 warnings".
`vite.config.ts` is infra-owned; vitest config stays in its own file.

Services take a `uow` in their constructor (`IngressService(uow)`), which is what makes
them testable without going through HTTP.

# Repository notes

- **Commits**: never add a `Claude-Session:` trailer (see the top of this file). The
  T-01, T-02 and T-03 commits carry one; do not copy their message format.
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
  depend on it via `npm ci`. **There is no backend lockfile.**
- The host `frontend/node_modules` may have been installed from another branch; run
  `npm ci` before trusting a host `lint`/`test` result.
- `backend/alembic.ini` has a hardcoded `sqlalchemy.url` that nothing uses —
  `alembic/env.py` reads `settings.DATABASE_URL`.

# Common issues

- **Frontend changes not showing**: they should hot-reload. Check `dcl logs -f web`;
  the compose file already sets `VITE_USE_POLLING=1` because Docker Desktop does not
  deliver fsevents reliably. Last resort: `dcl restart web`.
- **Backend changes not showing**: `uvicorn --reload` only watches `/app`, and only
  `backend/app` and `backend/alembic` are mounted. `pyproject.toml` and `tests/` need
  `dcl up -d --build api`. Celery tasks need `dcl restart worker beat`.
- **Tests pass/fail "for no reason"**: you edited `backend/tests/` and did not rebuild —
  the container runs the baked copy.
- **No low-stock alerts appearing**: check `dcl logs worker` for `attached to a different
  loop`. Use `POST /api/v1/alerts/evaluate` to run the evaluation inline.
- **Nothing starts**: check `dcl logs migrate`. If the migration fails, `api`, `worker`
  and `beat` never start — by design.
- **Prod fails with `REDIS_PASSWORD is required`**: `infra/.env` has it empty. Note the
  inverse: a prod deploy with the example's placeholder `JWT_SECRET` starts fine.
- **"El carrito expiró"**: the cart meta key's TTL (`STOCK_LOCK_TTL_SEC`, counted from
  cart *creation*, which the Despacho page does on mount) elapsed. The per-line countdown
  in the drawer counts from add time, so it can show minutes left on an expired cart. The
  frontend recreates a cart on `not_found`; items must be re-added.
