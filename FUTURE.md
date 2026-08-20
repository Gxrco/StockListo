# FUTURE.md — StockListo next steps

Central backlog. One section per board card, plus a cross-cutting section for things that
belong to no single card but block everything.

Each item carries a status verdict from a full read of the code on **2026-08-13**:

| Verdict | Meaning |
|---|---|
| ✅ Done | Implemented and coherent end to end |
| 🟡 Partial | Works for the happy path, missing a required part of the feature |
| 🔴 Broken | Exists but does not do what it claims, or is dead code |
| ⬜ Missing | Not implemented at all |

Priorities: **P0** = correctness/data integrity, **P1** = required for the feature to be
usable, **P2** = polish.

---

## Snapshot

| Board card | Board status | Actual state |
|---|---|---|
| Complete outcome inventory feature | Not started | 🟡 Cart + FEFO checkout work; no lot choice, no dispatch note, broken reservation lock |
| Handle income inventory by batch | Not started | 🟡 One lot per submission; no multi-line invoice, no lot management UI |
| Improve business rule for alerts | Not started | 🔴 Every rule is hardcoded; the whole settings table is inert |
| Improve UI system and animations | Not started | 🟡 Tokens + primitives exist; animation library missing, 5 hand-rolled tables |
| Complete dashboard functionality | Not started | 🟡 KPIs and chart real; three inert buttons, polls a dead endpoint, ADMIN-only |
| Autorization and detail by batch | Not started | 🟡 Approve/reject works; no lot-level detail, no reason, non-atomic |
| Complete differed income inventory | In progress | 🟡 Queue + replay work; requests live as JSON in an alert, invisible to their author |

Two findings outrank everything on the board: the dispatch reservation lock does not lock
(**A-1**), and there are no tests while CI runs them anyway (**X-1**).

---

## A. Complete outcome inventory feature

Dispatch today: `Despacho.tsx` → `ProductDispatchDialog` → Redis cart → `CartDrawer`
checkout → per-lot `DESPACHO` Kardex rows. Product search, category filter, unit/box
toggle, TTL countdown and the pending-authorization path all work.

### A-1 · Fix the stock reservation lock — 🔴 P0

`app/services/dispatch_service.py:29`

```python
LOCK_KEY = "lock:lote:{lote_id}:cart:{cart_id}"
```

The cart id is part of the key, so two carts reserving the same lot generate two different
keys and both `SET NX` calls succeed. The lock excludes nothing. Two operators can each
reserve the last 10 units of a lot; the second one to check out gets a raw `out_of_stock`
after already believing the reservation was held.

- Key on the lot alone (`lock:lote:{lote_id}`) and store the holder + quantity as the
  value, or move to a reserved-quantity counter per lot (`HINCRBY`) so partial
  reservations from different carts can coexist correctly.
- Release on remove-item, cart delete, checkout and TTL expiry — all four paths.
- Add `with_for_update()` when re-reading lots in `_execute_dispatch`. `CLAUDE.md`,
  `BACKEND.md` and the router docstrings all claim `SELECT ... FOR UPDATE` exists; it does
  not appear anywhere in the codebase.

### A-2 · Let the user choose the lot — ⬜ P1

Allocation is fully automatic in `DispatchService.add_item`: it walks
`list_active_for_product` (FEFO) and splits the quantity across lots. The dialog *displays*
the first four lots but they are not selectable.

The product requirement is that the dispatch note lists products with boxes/units and the
user decides which lot goes out.

- `POST /dispatch-carts/{id}/items` should accept an optional
  `lotes: [{loteId, cantidad}]`. When absent, keep FEFO as the default.
- Reject a manual selection that exceeds `cantidad_actual`, mixes inactive lots, or picks
  an expired lot without an explicit override flag.
- In `ProductDispatchDialog`, make the lot list selectable with a per-lot quantity input,
  a "FEFO automático" default toggle, and a warning when the manual pick skips an
  earlier-expiring lot.

### A-3 · Fix box→unit conversion across lots — 🔴 P1

`dispatch_service.py:70`

```python
unidades_solicitadas = cantidad if unit == "unidad" else cantidad * (lotes[0].unidades_por_caja if lotes else 1)
```

`unidades_por_caja` is a **per-lot** column, but the whole request is converted using the
first lot's packaging. Ordering 3 boxes of a product whose lots are packed 25/u and 12/u
dispatches the wrong number of units. `ProductDispatchDialog` repeats the same assumption
client-side (`firstLot?.unidadesPorCaja`).

Resolve the conversion per allocated lot, and surface the packaging per lot in the dialog
instead of one global "Caja (N uds)" label.

### A-4 · Introduce the dispatch note as a real entity — ⬜ P1

A dispatch currently exists only as N Kardex rows sharing `referencia = cart_id`. There is
no header, so there is no document number, no recipient, no reason, no total, and no way to
reprint what was handed over.

- New table `despachos` (id, `numero` consecutive, `id_usuario`, `id_usuario_autoriza`,
  destino/solicitante, observaciones, `estado`, totals, `created_at`) plus
  `despacho_lineas` (producto, lote, cantidad, unidad presentada, costo unitario).
- Kardex rows reference `id_despacho` instead of a Redis cart id.
- `GET /despachos`, `GET /despachos/{id}` and a printable note view in the frontend.
- Makes A-2, C-4 (authorization detail) and E-2 (dashboard) straightforward instead of
  each re-deriving structure from Kardex.

### A-5 · Delete or rebuild `routers/dispatches.py` — 🔴 P1

The router queries Kardex rows with `tipo="DESPACHO_PENDIENTE"`. Nothing writes such rows —
pending dispatches are alerts. Consequences:

- `GET /dispatches?status=pending` always returns `[]`; the Dashboard polls it every 30s
  and adds `pendingDispatches.length` (always 0) to the sidebar badge.
- `POST /dispatches/{id}/authorize` always 404s. It also contains a second, dead
  authorization mechanism (zero-quantity `DESPACHO` marker rows) that competes with the
  alert flow.

Either delete the module and its frontend callers, or re-point it at the `despachos` table
from A-4. Do not leave both authorization mechanisms in the tree.

### A-6 · Adjustments, returns and cancellation — ⬜ P2

`tipo` is only ever `INGRESO` or `DESPACHO`. There is no writer for `AJUSTE`, no return, no
way to reverse a mistaken dispatch on an append-only ledger, and no way to write off an
expired lot. Add `AJUSTE` / `DEVOLUCION` movements with a mandatory reason, ADMIN-only,
always as a new compensating row.

---

## B. Handle income inventory by batch

`IngressWizardDialog` (4 steps) + `POST /stock-ingress` work: `costoTotal ↔ costoUnitario`
derivation, weighted-average cost recalculation, lot creation and the `INGRESO` Kardex row
are all correct.

### B-1 · Multi-line ingress per invoice — ⬜ P1

One request creates one lot for one product. A supplier invoice with eight products
requires running the wizard eight times, produces eight unrelated lots, and eight separate
authorization requests when submitted by an operator.

- `POST /stock-ingress/batch` accepting a header (proveedor, `numeroFactura`, fecha) plus
  N lines, executed in a single UoW transaction.
- Wizard: keep steps 1–3 as "add line", then a review step listing all lines with
  per-line edit/remove and a combined total before confirming.
- One authorization request per invoice, not per line (ties into C-4 and D-2).

### B-2 · Lot management UI — ⬜ P1

`GET /products/{id}/lots` exists but is only consumed by the dispatch dialog. From
`Inventario` there is no way to see a product's lots, their remaining quantity, cost, or
expiry — the data is only reachable by walking the Kardex.

- Lot detail panel on the product row: lots with quantity, unit cost, supplier, invoice,
  entry date, expiry, and a state chip (activo / agotado / vencido).
- Correct a lot's expiry date or invoice number (metadata only — quantity and cost must
  stay immutable, adjust via A-6).
- Deactivate an expired lot so it stops being FEFO-eligible. `activo` exists on `Lote` and
  is never set to `False` by any code path.

### B-3 · Inline product creation in the wizard — 🔴 P2

The wizard's own docstring says *"Step 1 — Search / select product (or create new
inline)"*. There is no create path; if the product does not exist the user must abandon the
wizard, go to Inventario, create it, and start over. Either implement it or fix the
docstring.

### B-4 · Re-validate on execution, not only on request — 🟡 P1

`IngressService.register` validates `fecha_vencimiento > today`, positive quantities and
cost exclusivity. `_execute_ingress` — the path used when an ADMIN approves a queued
request days later — re-validates none of it. An ingress requested with an expiry two days
out can be approved after it has passed. Move validation into `_execute_ingress` (or a
shared validator called by both).

---

## C. Improve business rule for alerts

### C-1 · Make `configuracion_sistema` actually do something — 🔴 P0

The migration, model, repository, `/api/v1/config` endpoints and two full Configuración tabs
persist nine settings. **No service and no task reads any of them.** Grepping the settings
outside `config.py` / `configuracion_repo.py` returns nothing.

Every toggle in the UI is a lie to the user:

| Setting | Should control | Actually |
|---|---|---|
| `alertasStockActivas` | low-stock evaluation | `low_stock.py` always runs |
| `alertasVencimientoActivas` | expiry evaluation | `expiring_lots.py` always runs |
| `diasAnticipacionVencimiento` | expiry window | hardcoded `timedelta(days=30)`, critical at 7 |
| `alertasIngresoPendiente` / `alertasDespachoPendiente` | whether request alerts are raised | always raised |
| `requerirAuthIngresoOperador` | whether operators queue their ingress | always queued, based only on `role != "ADMIN"` |
| `requerirAuthDespacho` | whether dispatch needs approval | same |
| `despachoAuthUmbralUnidades` / `despachoAuthUmbralMonto` | threshold-based approval | never compared against anything |

The `Settings.DISPATCH_AUTH_THRESHOLD_UNITS` / `_AMOUNT` env vars in `core/config.py` are
equally unused.

- Load the singleton config in `IngressService.register`, `DispatchService.checkout` and
  both Celery tasks; cache it per request (or in Redis with invalidation on PATCH).
- Replace `usuario_role != "ADMIN"` with a policy function:
  `needs_authorization(user, operation, totals, config)` — role, plus unit threshold, plus
  amount threshold, plus the per-operation toggles.
- Until this lands, either hide the inert switches or badge them "no aplicado todavía".

### C-2 · Fix the daily dedup suppressing re-alerts — 🟡 P1

`alerta_repo.upsert_for_day` conflicts on `(id_producto, tipo, fecha_evaluacion_dia)` and
its `DO UPDATE ... WHERE estado='PENDIENTE' AND leida=false` means: once an admin marks a
stock alert read, **no further alert for that product fires for the rest of the day**, even
if stock keeps falling from WARNING to CRITICAL. Re-open the alert when severity worsens,
or key the dedup on `(producto, tipo, severidad, día)`.

### C-3 · Give operators visibility into their own requests — ⬜ P1

`GET /alerts` is `AdminOnly` and `/alertas` is ADMIN-only in the router. An operator submits
an ingress or dispatch, sees a toast, and then has no way to learn whether it was approved
or rejected. Add a `GET /alerts/mine` (or scope the list by `id_usuario_solicitante`) plus
a "Mis solicitudes" view for OPERATOR.

### C-4 · Alert quality — 🟡 P2

- `create_auth_alert` forces `id_producto = NULL` for authorization types (to escape the
  daily unique constraint), so `producto` is never joined and the product name is
  re-parsed out of `payload_json` by `_payload_product_name`. Split authorization requests
  into their own table (see D-1) and give the constraint back its meaning.
- Severity for authorization requests is always `INFO`, regardless of value dispatched.
- No notification channel at all — alerts only exist inside the app.
- `low_stock` uses `stock_actual <= stock_minimo` while `producto_repo.list_paginated(status="low")`
  additionally requires `stock_actual > 0`, so a zero-stock product is "out" in the table
  but still counted in `productosStockBajo`. Pick one definition.

---

## D. Complete differed income inventory *(in progress)*

The queue-and-replay mechanism works: operator submits → `INGRESO_PENDIENTE` alert with a
JSON snapshot → admin approves → `execute_from_payload` replays it with
`id_usuario_autoriza` recorded. Keep it; the gaps are around it.

### D-1 · Promote pending operations to a real table — ⬜ P1

A pending ingress is `json.dumps(...)` inside `alertas_sistema.payload_json`. That means no
schema, no FK integrity, no queryability ("show pending ingresses for supplier X" is
impossible), no versioning, and silent breakage if the payload shape ever changes while
rows are in flight.

- `solicitudes_pendientes` (tipo, estado, `id_usuario_solicitante`, `id_usuario_resolutor`,
  fechas, motivo de rechazo) + typed line rows.
- The alert becomes a pointer to the request, not its storage.
- Migrate in-flight `payload_json` rows in the same migration.

### D-2 · Request lifecycle — ⬜ P1

Missing entirely:

- **Edit before approval** — an admin who spots a wrong cost must reject and ask the
  operator to redo it.
- **Cancel by the author** — an operator cannot withdraw their own request.
- **Expiry** — requests stay `PENDIENTE` forever. Stale ones should auto-expire (a Celery
  task; `cart_audit` is already scheduled every 60s and currently only logs a line, so it
  is a natural home).
- **Rejection reason** — `POST /alerts/{id}/reject` takes no body; the operator learns
  nothing.

### D-3 · Make approval atomic — 🔴 P0

`alerts.approve_alert` calls `execute_from_payload`, which **commits inside the service**,
and only then calls `set_estado(alert_id, "APROBADA")` and commits again. If the second
commit fails, the ingress is applied and the request stays `PENDIENTE` — approve it again
and the stock is added twice.

Have the services stop committing when they run inside an approval (pass the UoW through,
commit once at the router boundary), and add a uniqueness guard so the same request can
never be executed twice.

### D-4 · Rescue dispatch approvals against stale lots — 🟡 P1

`DispatchService.execute_from_payload` replays the exact `loteId`s snapshotted when the
cart was built. Locks were released at request time, so those lots may be gone; approval
then throws `out_of_stock` with a raw message and the admin has no path forward.

Re-run FEFO allocation at approval time for any line whose snapshotted lots no longer cover
the quantity, show the admin what changed, and let them approve the re-allocated version or
reject.

---

## E. Complete dashboard functionality

Real today: 4 KPI cards, the 30-day ingress/dispatch bar chart, the critical-stock panel and
the last-10-transactions table.

### E-1 · Wire or remove the fake controls — 🔴 P1

`Dashboard.tsx:242-256` renders **Filtrar**, **Ordenar** and a "⋯" button with no
`onClick`. `Dashboard.tsx:166-169` renders a **Mensual / Diario** segmented control built
from two `<span>`s — not even clickable. All four look enabled and do nothing.

Implement the period toggle (the backend already groups by day; add a month grouping),
implement filter/sort on the transactions table, and delete the "⋯".

### E-2 · Stop polling the dead endpoint — 🔴 P1

`pendingDispatchesData` queries `/dispatches?status=pending` every 30s. Per **A-5** that
endpoint can never return anything, so `setUnreadCount(unreadCount + pendingDispatches.length)`
always adds zero and the sidebar badge under-reports. Point it at pending authorization
alerts.

### E-3 · A dashboard for non-admins — ⬜ P1

`Home` sends anyone who is not ADMIN to `/inventario`, because `/reports/dashboard` and
`/alerts` are both ADMIN-only. An operator's landing page is a bare product table. Give
OPERATOR a scoped dashboard: their pending requests, today's activity, low-stock products
they can act on.

### E-4 · Fix the dashboard aggregation query — 🟡 P2

`reports.report_dashboard` calls `productos.list_paginated` **three times** (once with
`limit=1`, twice with `limit=1000`), loads every product into Python to sum the valuation,
and discards two of the three results. It also counts inactive products in
`totalProductos`, and `despachosMes` counts Kardex *rows* (one per lot) rather than
dispatch operations.

Replace with SQL aggregates (`SUM(stock_actual * costo_promedio_ponderado)`,
`COUNT(*) FILTER (WHERE activo)`), and count operations once A-4 gives dispatches a header.

### E-5 · Zero-fill the chart — 🟡 P2

`chartData` only contains days that had movements, so the bar chart silently compresses
gaps and misrepresents activity density. Generate the full 30-day series server-side.

### E-6 · Reports as a backend concern — 🟡 P2

Every CSV export in `Reportes.tsx` is built in the browser from data already fetched, and
all four report endpoints cap at 500–1000 rows with no pagination and no date filter on
`/reports/stock` or `/reports/valuation`. `reports.py` imports `StreamingResponse` and
`openpyxl` is a declared dependency, but no export endpoint exists. Add server-side
CSV/XLSX streaming endpoints and paginate.

---

## F. Autorization and detail by batch

### F-1 · Lot-level detail before approving — ⬜ P1

An `AlertRow` shows one sentence: *"Despacho pendiente: 120 uds. (Agua 500ml) — solicitado
por Juan"*. The admin approves without seeing which lots, what expiry dates, what unit
costs, or what the operation is worth. The data is all sitting in `payload_json`, unused.

- Expandable detail per request: per line → product, requested boxes/units, resolved lots,
  expiry per lot, unit cost, line total, request total.
- Flag lines whose lots have changed since the request (ties to D-4) and lines that would
  push a product under its minimum.
- Show the requester, the request time, and how long it has been waiting.

### F-2 · Approve/reject with a reason and an audit trail — ⬜ P1

`reject` takes no reason; neither writes an audit record beyond `estado` and
`id_usuario_autoriza` on the resulting Kardex row. There is no screen anywhere that answers
"who authorized this movement, and when".

- Required reason on reject, optional note on approve.
- Authorization history view; surface `id_usuario_autoriza` in the Kardex table (the column
  exists, is populated, and is never displayed).

### F-3 · Partial approval — ⬜ P2

Approval is all-or-nothing. For a multi-line request (B-1), the admin should be able to
approve some lines and reject others, or reduce a quantity, without a full round trip.

---

## G. Improve UI system and animations

### G-1 · Install the animation layer — 🔴 P1

`CartDrawer.tsx:162` and `Toast.tsx:41` use `animate-in`, `slide-in-from-right`,
`data-[state=open]:*`, `data-[state=closed]:*`. Those utilities ship with
`tailwindcss-animate`, which is **not in `package.json`** and not imported in
`globals.css`. Under Tailwind v4 they compile to nothing: the cart drawer snaps in and the
toasts appear with no transition.

Either add `tw-animate-css` / `tailwindcss-animate` and `@plugin` it in `globals.css`, or
hand-write the keyframes the way `.screen-modal` already does. Pick one approach and use it
everywhere.

### G-2 · Extract the table primitive — 🟡 P1

`Inventario`, `Reportes` (×4 tabs), `Kardex`, `Dashboard` and `Ingreso` each hand-roll the
same `<table>` with copy-pasted header, empty state, loading state and cell classes.
Spacing and empty-state wording already drift between them.

Build `<DataTable>` (columns, loading skeleton, empty state, sort, pagination footer)
plus `<EmptyState>` and `<Skeleton>`, then migrate all six.

### G-3 · Finish the component library — 🟡 P2

- `ui/Select.tsx` exists and is imported by nothing — every page uses a raw `<select>` with
  a duplicated class string (`inputCls` is redeclared per page).
- No `Card`, `Badge`, `Tooltip`, `Pagination`, `Drawer` primitives, though the Radix
  packages for tooltip/popover/dropdown/checkbox/avatar/separator are all installed and
  unused.
- Two parallel token systems in `globals.css` (`@theme --color-primary` and
  `:root --primary: 187 96% 20%`) with the `@theme` half largely unused. Collapse to one.

### G-4 · Responsive and accessible — ⬜ P2

The sidebar is a fixed `w-60` with no mobile collapse; tables have no horizontal scroll
container except the Dashboard's; modals are full-screen on desktop with no small-viewport
treatment. No focus-visible pass, no `aria-live` on toasts, no keyboard path through the
ingress wizard.

### G-5 · Loading and error states — 🟡 P2

Skeletons exist only on the Despacho product grid. Everywhere else it is "Cargando..." in a
table cell. Query errors are mostly unhandled — `Kardex` is the only page that renders
`isError`; the rest render an empty table, indistinguishable from "no data".

---

## X. Cross-cutting

### X-1 · There are no tests, and CI runs them — 🔴 P0

No `backend/tests/`, no frontend test files. `.github/workflows/ci.yml` runs
`pytest -x --cov=app` and `npm test -- --run`; both fail on collection, so **every push to
`main` is red** and neither `ruff` nor `mypy` results get looked at.

Minimum first pass, in priority order:

1. `IngressService` — cost derivation both directions, weighted-average recalculation,
   the authorization branch.
2. `DispatchService` — FEFO allocation across multiple lots, unit/box conversion (A-3),
   reservation and release (A-1), checkout atomicity.
3. Approval replay — `execute_from_payload` for both operations, double-execution guard
   (D-3).
4. RBAC — each role against each endpoint.
5. Kardex running balance — the `text()` window-function query with a date cursor.

### X-2 · `mypy --strict` almost certainly does not pass — 🟡 P1

`[tool.mypy] strict = true`, yet routers are full of untyped dicts, `getattr(u, "nombre",
...)`, function-scoped imports and `# type: ignore` in `main.py`. Run it, then either fix
the code or relax the config to something the team will actually keep green.

### X-3 · Repo hygiene — 🟡 P2

Mostly resolved on **2026-08-18**:

- ✅ `.gitignore` now excepts all four official docs (`README`, `CLAUDE`, `FUTURE`,
  `plan`) and says out loud that a new doc needs its own exception.
- ✅ The empty root `package-lock.json` is deleted. `frontend/package-lock.json` is the
  real one and both CI and the Docker build depend on it.
- ✅ `backend/.dockerignore` and `frontend/.dockerignore` added — the build context was
  shipping `backend/.venv` (285 MB) and `frontend/node_modules` (256 MB) into the images.
- 🔴 **Still open**: `backend/alembic/versions/0003_auth_alerts.py` declares revision
  `0004_auth_alerts`. Filename and revision id disagree; `0005` depends on the id.
  → `plan.md` § T-01.
- 🟡 **Still open**: `.pyc` files and `backend/.venv` remain in the working tree. They are
  ignored by git and excluded from Docker builds, so this is cosmetic now.

### X-4 · Documentation drift — ✅ resolved 2026-08-18

`BACKEND.md`, `FRONTEND.md` and `DEV_SETUP.md` are **deleted**. The first two were the
original design prompts, describing `SELECT FOR UPDATE`, working Redis locks, an `AJUSTE`
movement type and CSV export endpoints that never existed. `DEV_SETUP.md` documented a
`docker-compose.dev.yml` and a `dev.sh` that were never in the repository.

Four docs remain, each with a distinct job:

| Doc | Role |
|---|---|
| `README.md` | How to run, configure and operate. Single source of truth for setup. |
| `CLAUDE.md` | Repo contract for agents: patterns, conventions, known deviations. |
| `FUTURE.md` | This file. What is missing or broken, with a verdict per feature. |
| `plan.md` | Execution board: isolated task cards with file ownership. |

### X-5 · Docker standardization — ✅ resolved 2026-08-18

Both stacks were rebuilt and **verified running end to end** (local: SPA + HMR, login,
migrations at head; prod: nginx SPA, client-side routing fallback, API through the proxy,
gzip, immutable asset caching).

What was wrong and is now fixed:

- The production stack **could not start at all** — `docker-compose.prod.yml` requires
  `REDIS_PASSWORD` and `infra/.env` did not define it.
- `DATABASE_URL` / `REDIS_URL` lived in `.env` while both compose files overrode them,
  so the file disagreed with reality in every environment. They are now derived per stack
  and removed from `.env`.
- No `.dockerignore` anywhere: builds shipped `backend/.venv` and `frontend/node_modules`
  into the images, and the frontend's `COPY . .` overwrote the container's linux
  `node_modules` with darwin binaries.
- The frontend Dockerfile ran `npm install` against a `package.json` copied without its
  lockfile — non-reproducible builds — and inlined its nginx config through a `printf`
  heredoc that duplicated `infra/nginx/default.conf`. There is now one config,
  `frontend/nginx.conf`.
- Local development required a manual `npm run build` into a bind-mounted `frontend/dist`,
  which was gitignored (blank page on a fresh clone) and in practice stale. Local is now
  a Vite dev server with HMR; nginx exists only in production.
- `alembic upgrade head` ran from the api container's `CMD`, racing with worker and beat.
  Both stacks now use a one-shot `migrate` service that everything else waits on via
  `service_completed_successfully`.

Remaining infra work is **not** parked — it is `plan.md` § T-02 (CI is still red).

---

## Suggested order

1. **X-1** tests + **A-1** reservation lock + **D-3** atomic approval — data integrity, and
   nothing else is safe to refactor until tests exist.
2. **C-1** wire the config table — it unblocks every alert and authorization rule and stops
   the settings UI from lying.
3. **A-4** dispatch header + **D-1** pending-requests table — the two schema changes that
   the rest of the roadmap keeps working around.
4. **A-2 / A-3** lot selection and correct conversion, **B-1** multi-line ingress — the two
   headline features.
5. **F-1 / F-2** authorization detail, **C-3** operator visibility, **E-1 / E-2 / E-3**
   dashboard.
6. **G-1 / G-2** animations and the table primitive, then the remaining P2 polish.
