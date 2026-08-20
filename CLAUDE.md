# CLAUDE.md

Guidance for Claude Code (claude.ai/code) when working in this repository.

> **Companion docs.** This file describes what exists **today**. If you find a
> discrepancy between this file and the code, the code wins — fix this file.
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

- **Backend**: FastAPI + SQLAlchemy 2.0 async + PostgreSQL 16 + Redis + Celery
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
| Code | Bind-mounted from the host | Baked into the image |
| Backend image | `Dockerfile` target `dev` | target `runtime`, non-root |
| Published ports | 5173, 8000, 5432, 6379 | only `HTTP_PORT` |
| Missing secrets | fall back to defaults | **abort the deploy** |

Both run a one-shot **`migrate`** service (`alembic upgrade head`) that `api`, `worker`
and `beat` wait on via `service_completed_successfully`. Never add `alembic upgrade head`
back into a service command — that reintroduces the race this design removed.

**There is no `frontend/dist` build step in local anymore.** `npm run build` is only for
the production image. Editing `.tsx` hot-reloads; editing `.py` reloads uvicorn. Only a
dependency change (`pyproject.toml` / `package.json`) needs `--build`.

`worker` and `beat` mount the code but do **not** auto-reload: after touching
`app/tasks/**`, run `dcl restart worker beat`.

## Verification

```bash
dcl exec api ruff check .          # currently 96 findings
dcl exec api mypy app              # currently 91 errors, config says strict
dcl exec api pytest                # no backend/tests/ exists — exits 5
dcl exec api alembic current

cd frontend && npm run typecheck   # passes
npm run lint                       # no eslint config file exists — fails
npm test -- --run                  # no test files exist — fails
```

Those four failures are pre-existing, not something you broke. `plan.md` § T-01 to T-03
fix them; until then, report before/after counts rather than claiming green.

### Migrations

```bash
dcl run --rm migrate                                    # apply pending
dcl exec api alembic revision --autogenerate -m "desc"
dcl exec api alembic downgrade -1
```

Current chain: `0001` → `0002` → `0003` (update_admin_email) → `0004_auth_alerts` →
`0005_system_config`. Note the file `0003_auth_alerts.py` actually declares revision
`0004_auth_alerts` — filename and revision id disagree. Do not rename it without also
fixing `down_revision` in `0005`. (`plan.md` § T-01 does this deliberately.)

# Architecture

## Backend layout

```
backend/app/
├── api/v1/routers/     # HTTP layer — auth, users, categories, suppliers, products,
│                       # stock_ingress, dispatch_carts, dispatches, kardex, reports,
│                       # alerts, config, health
├── services/           # auth_service, ingress_service, dispatch_service
├── repositories/       # SQLAlchemy async queries (Repository Pattern)
├── models/             # Producto, Lote, MovimientoKardex, AlertaSistema, Categoria,
│                       # Proveedor, Usuario, RefreshToken, ConfiguracionSistema
├── schemas/            # Pydantic DTOs (CamelModel → camelCase aliases on the wire)
├── db/                 # async session factory, AsyncUnitOfWork
├── core/               # config, JWT + argon2, RFC 7807 problems, structlog
├── tasks/              # Celery: low_stock, expiring_lots, cart_audit
└── main.py             # app factory, middleware, exception handlers
```

### Patterns actually in use

- **Unit of Work** (`db/uow.py`): one `AsyncSession` + all repositories, opened per
  request with `async with AsyncUnitOfWork() as uow`. Services call `uow.commit()`.
- **Repository Pattern**: no raw SQL in routers. One exception by design — the Kardex
  running-balance query in `kardex_repo.list_with_running_balance` uses `text()` with a
  CTE + window function.
- **Append-only Kardex**: `movimientos_kardex` is never updated or deleted. Corrections
  are new rows.
- **RFC 7807 problems**: all errors go through `core/problems.py` helpers
  (`not_found`, `validation_error`, `out_of_stock`, `lock_conflict`, `forbidden`,
  `invalid_credentials`, `conflict`). The frontend branches on `problem.type`.
- **Redis cart**: dispatch carts live only in Redis (`cart:{id}:meta`, `cart:{id}:items`)
  with a TTL from `STOCK_LOCK_TTL_SEC` (default 900s). There is no cart table.

### Known deviations from the intended design

These are real; do not "document around" them. See `FUTURE.md` for the fixes.

- **Stock reservation is not mutually exclusive.** `LOCK_KEY` is
  `lock:lote:{lote_id}:cart:{cart_id}` — because the cart id is part of the key, two
  different carts reserving the same lot produce two different keys and both `SET NX`
  calls succeed. The lock prevents nothing across carts.
- **There is no `SELECT ... FOR UPDATE` anywhere.** Checkout re-reads lots with
  `session.get()` and raises `out_of_stock` if the quantity dropped. Concurrency safety
  relies on that check plus the DB `CHECK (cantidad_actual >= 0)` constraint.
- **`configuracion_sistema` is write-only.** The table, the `/api/v1/config` endpoints and
  the whole Configuración → Alertas / Autorizaciones UI persist nine settings that **no
  service or task reads**. Alert windows and authorization rules are hardcoded.
- **`api/v1/routers/dispatches.py` is dead code.** It looks for Kardex rows with
  `tipo="DESPACHO_PENDIENTE"`, but pending dispatches are stored as *alerts*, not Kardex
  rows. `GET /dispatches?status=pending` always returns `[]` and
  `POST /dispatches/{id}/authorize` always 404s. The Dashboard still polls it every 30s.

## Data model

- **Producto** — `codigo` (unique), `nombre`, `unidad_base`, `stock_minimo`,
  `stock_actual` and `costo_promedio_ponderado` (both materialized, updated by services
  inside the UoW), `id_categoria` (required, 1:N).
- **Lote** — one row per ingress. `cantidad_inicial`, `cantidad_actual`,
  `unidades_por_caja`, `costo_total`, `costo_unitario`, `fecha_vencimiento`,
  `numero_factura`, `id_proveedor`. Check constraints keep `0 <= cantidad_actual <=
  cantidad_inicial`.
- **MovimientoKardex** — append-only. `tipo` is `INGRESO` or `DESPACHO` (there is no
  `AJUSTE` writer anywhere in the codebase). Holds `id_usuario`, `id_usuario_autoriza`,
  signed `cantidad`, `saldo_post_movimiento`, `referencia` (invoice number for ingress,
  cart id for dispatch).
- **AlertaSistema** — carries two different concerns:
  - *System alerts* (`STOCK_MINIMO`, `VENCIMIENTO`) — generated by Celery, deduped by the
    `uq_alerta_dia` unique constraint on `(id_producto, tipo, fecha_evaluacion_dia)`.
  - *Authorization requests* (`INGRESO_PENDIENTE`, `DESPACHO_PENDIENTE`) — carry the full
    operation snapshot in `payload_json` and are replayed on approval. These are created
    with `id_producto = NULL` so they escape the daily unique constraint.
  - `estado`: `PENDIENTE | APROBADA | RECHAZADA | RESUELTA`.
- **ConfiguracionSistema** — singleton row, currently inert (see above).

## Business flows

### Ingress — `POST /api/v1/stock-ingress`

Input is `(cantidadCajas, unidadesPorCaja)` plus **exactly one** of `costoTotal` or
`costoUnitario`; the service derives the other. Stock is always stored in base units
(`cantidadCajas × unidadesPorCaja`).

- **ADMIN** → executes immediately: creates a `Lote`, appends an `INGRESO` Kardex row,
  recomputes the product's weighted average cost, bumps `stock_actual`.
- **Any other role** → no stock change. Creates an `INGRESO_PENDIENTE` alert whose
  `payload_json` is the full request. Response is
  `{"requiresAuthorization": true, "alertaId": ...}`.

One request = one product = one lot. There is no multi-line / per-invoice batch ingress.

### Dispatch — `POST /api/v1/dispatch-carts/{id}/checkout`

1. `POST /dispatch-carts` creates a Redis cart.
2. `POST /dispatch-carts/{id}/items` allocates the requested quantity across active lots
   in **FEFO order** (`fecha_vencimiento ASC NULLS LAST, fecha_ingreso ASC`, from
   `lote_repo.list_active_for_product`) and writes the per-lot split into the cart line.
   The allocation is automatic — the user cannot pick a lot.
3. Checkout:
   - **ADMIN** → executes: decrements each lot and the product, appends one `DESPACHO`
     Kardex row per lot (negative `cantidad`), then re-evaluates `STOCK_MINIMO` alerts for
     the touched products.
   - **Other roles** → creates a `DESPACHO_PENDIENTE` alert holding the cart snapshot and
     releases the Redis cart. Stock is untouched until approval.

### Authorization — `POST /api/v1/alerts/{id}/approve|reject`

ADMIN-only. Approve reads `payload_json` and calls
`IngressService.execute_from_payload` or `DispatchService.execute_from_payload` with the
approver id (recorded in `id_usuario_autoriza`), then sets the alert to `APROBADA`.

Caveat: the service commits *before* `set_estado`, so approval is two commits, not one
atomic unit. A dispatch approval also replays the lot ids snapshotted at request time — if
those lots were consumed meanwhile, it fails with `out_of_stock` and the alert stays
`PENDIENTE`.

### Alerts — Celery Beat (`app/worker.py`)

| Task | Schedule | What it does |
|---|---|---|
| `low_stock.evaluate_low_stock` | every 300s | Upserts `STOCK_MINIMO` for `stock_actual <= stock_minimo`; `CRITICAL` at ≤50% of minimum; resolves alerts for products no longer low. |
| `expiring_lots.evaluate_expiring_lots` | daily 06:00 UTC | Upserts `VENCIMIENTO` for lots expiring within a **hardcoded 30 days**; `CRITICAL` at ≤7 days. |
| `cart_audit.audit_expired_carts` | every 60s | Logs a line. Does nothing else — Redis TTL already releases carts. |

`POST /alerts/evaluate` (and its `/alerts/run-evaluation` alias) runs both evaluations
inline for manual testing.

## Frontend layout

```
frontend/src/
├── pages/          Login, Dashboard, Inventario, Ingreso, Despacho, Kardex,
│                   Alertas, Reportes, Usuarios, Configuracion
├── components/
│   ├── ingress/    IngressWizardDialog (4 steps: producto → lote → costos → confirmar)
│   ├── dispatch/   ProductDispatchDialog, CartDrawer
│   ├── layout/     AppLayout, Sidebar, TopHeroCard
│   └── ui/         Button, Input, Modal, Select (unused), StatusChip, Toast
├── stores/         authStore (localStorage), cartStore (sessionStorage), alertStore
├── lib/            api (auto-refresh on 401 + RFC 7807 parsing), formatters,
│                   queryClient, useDebouncedValue, utils(cn)
├── routes.tsx      React Router, RequireAuth + RequireRole
└── styles/globals.css
```

### Design system

Tailwind v4, tokens declared twice in `styles/globals.css`: as `@theme` variables
(`--color-primary`, `--radius-btn`, …) and as raw HSL channels on `:root` (`--primary:
187 96% 20%`). Components consume the second form via `hsl(var(--primary))`.

- Primary `#025864` (dark teal) · Accent `#00D47E` (green) · Background `hsl(210 18% 91%)`
- `--radius-btn: 0.7rem`, `--radius-card: 0.9rem`
- Shared classes: `.app-card`, `.app-control`, `.brand-panel-pattern`, `.screen-modal*`
- `Modal` is a **full-screen** Radix Dialog that slides up, animated with hand-written
  keyframes in `globals.css`.

**`tailwindcss-animate` is not installed.** `CartDrawer` and `Toast` use `animate-in`,
`slide-in-from-right`, `data-[state=open]:*` utilities that do not exist in this build —
those classes are silently inert.

### Roles in the UI

| Route | ADMIN | OPERATOR | VIEWER |
|---|---|---|---|
| `/` Dashboard | ✅ | redirected to `/inventario` | redirected |
| `/inventario`, `/kardex` | ✅ | ✅ | ✅ |
| `/ingreso`, `/despacho` | ✅ | ✅ | ❌ |
| `/alertas`, `/reportes`, `/usuarios`, `/configuracion` | ✅ | ❌ | ❌ |

Because `/alerts` and `/reports/*` are ADMIN-only on the backend, an OPERATOR has **no way
to see the status of a request they submitted**.

`RequireRole` reads the persisted Zustand store only — it is a UX guard, not a security
boundary. Authorization is enforced server-side by `require_role(...)`.

# Security

- **Roles**: ADMIN (everything), OPERATOR (ingress + dispatch, both queued for approval),
  VIEWER (read-only).
- **Auth**: JWT access (`JWT_ACCESS_TTL_MIN`, default 30 min) + refresh (7 days, jti
  stored hashed in `refresh_tokens`). `get_current_user` re-reads the user from the DB on
  every request and rejects deactivated accounts.
- **Passwords**: argon2id via `argon2-cffi`.
- **Rate limiting**: slowapi, 300 req/min per IP, applied as a default limit.

# Conventions

- **Domain language is Spanish** (`producto`, `lote`, `despacho`, `cantidad`). Keep it —
  do not translate model or column names.
- **Wire format is camelCase**, Python is snake_case. Request/response DTOs extend
  `CamelModel`; several routers hand-build camelCase dicts instead. Both are acceptable in
  existing code; prefer `CamelModel` for anything new.
- **Every response is enveloped**: `{"data": ...}`, plus `{"meta": ...}` when paginated.
- **Frontend errors**: catch `ApiError` and branch on `e.problem.type`, then
  `toast.error(e.problem.detail)`. Never surface a raw exception.
- **Money is `Decimal`/`Numeric(14,4)` in Python and a string on the wire.** Do not let a
  cost become a JS `number` before formatting.

# Testing

There are **no tests** — no `backend/tests/`, no `*.test.tsx`, and no
`frontend/eslint.config.js` either. `.github/workflows/ci.yml` runs `pytest` and
`npm test -- --run` anyway, so CI is red on every push and nobody reads the `ruff` and
`mypy` output. Building the harness is `plan.md` § T-02 and § T-03.

Intended setup: pytest + pytest-asyncio (`asyncio_mode = "auto"` is already configured)
with `httpx.AsyncClient` for endpoints; vitest + Testing Library on the frontend, with
vitest configured in its own `vitest.config.ts` — `vite.config.ts` is infra-owned and
reads `VITE_API_PROXY_TARGET` / `VITE_USE_POLLING` from the compose file.

Services take a `uow` in their constructor (`IngressService(uow)`), which is what makes
them testable without going through HTTP.

# Repository notes

- **Docs**: only `README.md`, `CLAUDE.md`, `FUTURE.md` and `plan.md` exist, and each has
  a distinct job (see the table at the top). `BACKEND.md`, `FRONTEND.md` and
  `DEV_SETUP.md` were deleted on 2026-08-18 — they were original design prompts and a
  guide to a `docker-compose.dev.yml` / `dev.sh` that never existed. Do not resurrect
  them; extend the four that remain.
- `.gitignore` ignores `*.md` wholesale, with explicit `!` exceptions for those four.
  **A new doc needs its own exception or it will silently never be committed.**
- There is exactly one nginx config, `frontend/nginx.conf`, used only by the `runtime`
  target of `frontend/Dockerfile`. Local development has no nginx at all.
- `backend/.dockerignore` and `frontend/.dockerignore` are load-bearing: without them the
  build context drags in `backend/.venv` (285 MB of macOS binaries) and
  `frontend/node_modules`, whose darwin-native esbuild and rollup break inside the image.
- `frontend/package-lock.json` is the real lockfile and both CI and the Docker build
  depend on it via `npm ci`.

# Common issues

- **Frontend changes not showing**: they should hot-reload. Check `dcl logs -f web`;
  the compose file already sets `VITE_USE_POLLING=1` because Docker Desktop does not
  deliver fsevents reliably. Last resort: `dcl restart web`.
- **Backend changes not showing**: `uvicorn --reload` only watches `/app`, and only
  `backend/app` and `backend/alembic` are mounted. A `pyproject.toml` change needs
  `dcl up -d --build`. Celery tasks need `dcl restart worker beat`.
- **Nothing starts**: check `dcl logs migrate`. If the migration fails, `api`, `worker`
  and `beat` never start — by design.
- **Prod fails with `REDIS_PASSWORD is required`**: `infra/.env` is missing it. Production
  refuses to fall back to a default.
- **"El carrito expiró"**: the Redis cart TTL (`STOCK_LOCK_TTL_SEC`) elapsed. The frontend
  recreates a cart automatically on `not_found`; items must be re-added.
