# FUTURE.md — StockListo next steps

Central backlog. One section per feature area, plus a cross-cutting section for things that
belong to no single feature but block everything.

Each item carries a status verdict. First written from a full code read on 2026-08-13;
**re-verified against `main` @ `f72f18a` on 2026-11-14** (after T-01 and T-02 merged), with
corrected line numbers and the defects that audit found added under new ids.

| Verdict | Meaning |
|---|---|
| ✅ Done | Implemented and coherent end to end |
| 🟡 Partial | Works for the happy path, missing a required part of the feature |
| 🔴 Broken | Exists but does not do what it claims, or is dead code |
| ⬜ Missing | Not implemented at all |

Priorities: **P0** = correctness/data integrity, **P1** = required for the feature to be
usable, **P2** = polish. Every scheduled item names its `plan.md` card.

---

## Snapshot

| Area | Actual state |
|---|---|
| Outcome inventory (dispatch) | 🔴 Cart + FEFO work on the happy path; reservation excludes nothing, concurrent checkouts lose updates, box conversion wrong, expired lots dispatched first |
| Income inventory by batch | 🟡 One lot per submission; ingress also loses updates under concurrency; no multi-line invoice, no lot UI |
| Alert business rules | 🔴 Settings table inert; Celery `low_stock` fails ~half its runs; dedup suppresses worsening and piles up stale rows |
| UI system and animations | 🟡 Tokens + primitives exist; animation utilities inert, nine hand-rolled tables, no error states |
| Dashboard | 🟡 KPIs and chart real; three inert controls; ADMIN-only |
| Authorization and detail | 🔴 Approve/reject works sequentially; non-atomic, double-executable under concurrency, no reason, no resolver recorded |
| Deferred income | 🟡 Queue + replay work; requests live as JSON in an alert, invisible to their author |
| Safety net | 🟡 Backend tests and linters exist; frontend harness unpushed; **CI disabled**; toolchain unpinned |

Four findings outrank everything: concurrent stock writes lose updates (**A-7**), the
reservation excludes nothing (**A-1**), approval can execute twice (**D-3**, **D-5**), and
there is no running CI to catch regressions while fixing them (**X-6**).

---

## A. Outcome inventory (dispatch)

Dispatch today: `Despacho.tsx` → `ProductDispatchDialog` → Redis cart → `CartDrawer`
checkout → per-lot `DESPACHO` Kardex rows. Product search, category filter, unit/box
toggle and the pending-authorization path work on the happy path.

### A-1 · Fix the stock reservation — ✅ done 2026-11-14 (T-04)

`services/dispatch_service.py:36`: `LOCK_KEY = "lock:lote:{lote_id}:cart:{cart_id}"`. The
cart id is in the key, so two carts on one lot make two keys and both `SET NX` (`:96`)
succeed. The lock excludes nothing across carts — and the one thing it *does* block is the
same cart adding the same product twice, which fails with "reservado por otro usuario".

Replace with a per-lot reserved-quantity hash; the exact schema is fixed in `plan.md`
§ "Shared contracts". Release on remove, delete, checkout and expiry.

### A-2 · Let the user choose the lot — ✅ done 2026-11-14 (T-20)

Allocation is fully automatic in `DispatchService.add_item`. The dialog *displays* the
first four lots (`ProductDispatchDialog.tsx:152`) but they are not selectable. The
product requirement is that the dispatch note lists products with boxes/units and the
user decides which lot goes out.

- `POST /dispatch-carts/{id}/items` accepts an optional `lotes: [{loteId, cantidad}]`;
  FEFO stays the default.
- Reject a selection that exceeds availability, mixes inactive lots, or picks an expired
  lot without an explicit override.
- Selectable lot list with per-lot quantity, a "FEFO automático" toggle, and a warning
  when the pick skips an earlier-expiring lot.

Depends on A-4 to have somewhere to record the choice.

### A-3 · Fix box→unit conversion across lots — ✅ done 2026-11-14 (T-04, T-17)

`dispatch_service.py:79-83` converts the whole request with `lotes[0].unidades_por_caja`.
That column is per lot: 3 boxes of a product packed 25/u in one lot and 12/u in another
dispatches the wrong count. `ProductDispatchDialog.tsx:48` repeats it client-side, and
`CartDrawer.tsx:79` labels base units with the box unit ("75 cajas" for 3 boxes of 25).

### A-4 · Introduce the dispatch note as a real entity — ✅ done 2026-11-14 (T-19)

A dispatch exists only as N Kardex rows sharing `referencia = cart_id`. No header, no
document number, no recipient, no reason, no total, no reprint.

- `despachos` (id, consecutive `numero`, `id_usuario`, `id_usuario_autoriza`,
  destino/solicitante, observaciones, `estado`, totals, `created_at`) plus
  `despacho_lineas` (producto, lote, cantidad, unidad presentada, costo unitario).
- Kardex rows reference `id_despacho` instead of a Redis cart id.
- `GET /despachos`, `GET /despachos/{id}` and a printable note view.
- Unblocks A-2, F-1 and the `despachosMes` KPI (E-4).

### A-5 · Delete `routers/dispatches.py` — ✅ done 2026-11-14 (T-06)

It queries Kardex rows with `tipo == "DESPACHO_PENDIENTE"` (`routers/dispatches.py:112`).
Nothing writes such rows — pending dispatches are alerts. `GET /dispatches?status=pending`
always returns `[]`; `POST /dispatches/{id}/authorize` always 404s and calls a repository
method that does not exist (`:163-167`). It also carries a second, dead authorization
mechanism. Delete it and its frontend caller. `tests/api/test_rbac.py:107-121` asserts on
this route and must change with it.

### A-6 · Adjustments, returns and cancellation — ✅ done 2026-11-14 (T-28)

`tipo` is only ever `INGRESO` or `DESPACHO`. No `AJUSTE`, no return, no reversal of a
mistaken dispatch, no write-off of an expired lot. Add `AJUSTE` / `DEVOLUCION` with a
mandatory reason, ADMIN-only, always as a new compensating row. Needs a product decision.

### A-7 · Lost updates on stock and cost — ✅ done 2026-11-14 (T-04 dispatch, T-07 ingress)

*New 2026-11-14.* Both services read rows with `session.get()`, compute in Python and
write **absolute** values; there is no `FOR UPDATE` and no version column anywhere.

- Dispatch (`dispatch_service.py:252-264`): two concurrent checkouts of a 10-unit lot both
  read 10, both pass the `cantidad_actual < qty` check, both write 0 and commit. Twenty
  units leave on two Kardex rows; `CHECK (cantidad_actual >= 0)` never fires because no
  write is negative.
- Ingress (`ingress_service.py:176-188`): two concurrent ingresses of one product create
  both lots and both Kardex rows, but `stock_actual` and the weighted cost reflect only the
  last writer — `stock_actual` then permanently disagrees with `SUM(lotes.cantidad_actual)`.

Fix: lock lots (stable order) and the product row with `with_for_update()` before
computing. Testing it needs a two-connection fixture (T-15).

### A-8 · Cart hygiene — ✅ done 2026-11-14 (T-04)

*New 2026-11-14.*
- `cart:{id}:items` is written with `hset` (`dispatch_service.py:118`) and never expires;
  it is orphaned when the meta key does.
- The meta TTL is set at creation (`:47`) and never refreshed; Despacho creates the cart
  on page mount, so browsing 14 minutes leaves one minute to check out.
- No ownership check: anyone ADMIN/OPERATOR holding a cart id can read, change or check
  it out; the dispatch is attributed to whoever checks out.
- `cantidad` is unbounded (0 or negative makes an empty line that "checks out") and any
  `unit` other than `"unidad"` is treated as boxes (`routers/dispatch_carts.py:17-20`).
- FEFO allocates **already-expired** lots first: `lote_repo.list_active_for_product`
  (`:18-23`) has no expiry filter and sorts by expiry ascending.
- The operator path embeds every product name in `detalle varchar(500)`; a large cart
  overflows it and checkout returns 500.

### A-9 · Dispatch UI correctness — ✅ done 2026-11-14 (T-17)

*New 2026-11-14.* The dialog keeps `unit`/`cantidad`/`lockError` across products
(`ProductDispatchDialog.tsx:35-37`); "Vaciar carrito" and the expiry auto-remove are local
only and never call `DELETE /dispatch-carts/{id}` (`CartDrawer.tsx:61-66, 232`); the
per-line countdown counts from add time while the cart expires from creation; the dialog
says "FIFO"; costs go through `parseFloat` and float multiplication
(`CartDrawer.tsx:69, 121`; `ProductDispatchDialog.tsx:49-51`).

---

## B. Income inventory by batch

`IngressWizardDialog` (4 steps) + `POST /stock-ingress` work: `costoTotal ↔ costoUnitario`
derivation, weighted-average recalculation, lot creation and the `INGRESO` Kardex row are
correct for a single writer (see A-7 for concurrency).

### B-1 · Multi-line ingress per invoice — ✅ done 2026-11-14 (T-21)

One request creates one lot for one product. An eight-product invoice means eight wizard
runs, eight unrelated lots and eight separate authorization requests.

- `POST /stock-ingress/batch`: header (proveedor, `numeroFactura`, fecha) + N lines, in a
  single UoW transaction.
- Wizard: steps 1–3 as "add line", then a review step with per-line edit/remove and a
  combined total.
- One authorization request per invoice. Depends on D-1.

### B-2 · Lot management UI — ✅ done 2026-11-14 (T-22)

`GET /products/{id}/lots` exists but only the dispatch dialog uses it. From `Inventario`
there is no way to see a product's lots, quantity, cost or expiry.

- Lot panel per product: quantity, unit cost, supplier, invoice, entry date, expiry, state
  chip (activo / agotado / vencido).
- Correct a lot's expiry or invoice number (metadata only; quantity and cost stay
  immutable — adjust via A-6).
- Deactivate an expired lot. `Lote.activo` exists and **no code path ever sets it False**.

### B-3 · Inline product creation in the wizard — ✅ done 2026-11-14 (T-21)

`IngressWizardDialog.tsx:3` promises "Search / select product (or create new inline)".
There is no create path. Implement it, or fix the docstring (T-18 fixes the docstring).

### B-4 · Re-validate on execution, not only on request — ✅ done 2026-11-14 (T-07)

`IngressService.register` validates `fecha_vencimiento > today`, positive quantities and
cost exclusivity (`ingress_service.py:36-45`). `_execute_ingress` (`:119-212`) — the path
an ADMIN hits approving a request filed days earlier — validates none of it. An ingress
requested with an expiry two days out can be approved after it has passed.

### B-5 · Wizard form bugs — ✅ done 2026-11-14 (T-18)

*New 2026-11-14.*
- The step-3 `refine` (`IngressWizardDialog.tsx:37-40`, "selected cost > 0") has no `path`;
  `zodResolver` files the error under `errors[""]` while the UI reads `errors.root`
  (`:326, :336`). Submitting with no cost does nothing and shows nothing.
- "Atrás" wipes the previous step (Step 2/3 forms ignore saved state, `:186, :278-281`).
- Costs are coerced to numbers and posted as JSON numbers (`:35-36, :481, :483`).

---

## C. Alert business rules

### C-1 · Make `configuracion_sistema` actually do something — ✅ done 2026-11-14 (T-05, T-09, T-12)

The migration, model, repository, `/api/v1/config` endpoints and two Configuración tabs
persist nine settings. **No service and no task reads any of them.** Every toggle in the
UI is a lie.

| Setting | Should control | Actually | Card |
|---|---|---|---|
| `alertasStockActivas` | low-stock evaluation | always runs | T-05 |
| `alertasVencimientoActivas` | expiry evaluation | always runs | T-05 |
| `diasAnticipacionVencimiento` | expiry window | `expiring_lots.py:24` hardcoded 30 days, critical at 7 (`:41`) | T-05 |
| `requerirAuthIngresoOperador` | whether operators queue ingress | bare `role != "ADMIN"` (`ingress_service.py:52`) | T-09 |
| `requerirAuthDespacho` | whether dispatch needs approval | same (`dispatch_service.py:157`) | T-09 |
| `despachoAuthUmbralUnidades` / `_Monto` | threshold approval | never compared | T-09 |
| `alertasIngresoPendiente` / `alertasDespachoPendiente` | undefined — the alert row *is* the request's storage, so "don't raise it" cannot be the meaning | inert | product decision; T-12 badges them |

`Settings.DISPATCH_AUTH_THRESHOLD_UNITS` / `_AMOUNT` (`core/config.py:30-31`) are unread
too; T-09 deletes them.

### C-2 · Dedup suppresses worsening alerts — ✅ done 2026-11-14 (T-13)

`alerta_repo.upsert_for_day` conflicts on `(id_producto, tipo, fecha_evaluacion_dia)` with
`DO UPDATE … WHERE estado='PENDIENTE' AND leida=false` (`:153-156`). Marking an alert read
sets `leida=True` **and** `estado='RESUELTA'` (`:85-93`), so no further alert fires for
that product that day even if it falls from WARNING to CRITICAL. A product that recovers
and drops again the same day is suppressed too.

### C-3 · Operators cannot see their own requests — ✅ done 2026-11-14 (T-11)

`GET /alerts` is ADMIN-only (`routers/alerts.py:63-65`) and so are `/alertas` and
`/reportes`. An operator submits, sees a toast, and can never learn the outcome. The
requester is already a real column (`id_usuario_solicitante`), so `GET /alerts/mine` is a
straightforward filter.

### C-4 · Alert quality — 🟡 P2 · partly T-13

- Authorization requests have `id_producto = NULL` forced by the repository
  (`alerta_repo.py:173`) to escape the daily constraint, so the product name is re-parsed
  from `payload_json`. D-1 gives them their own table.
- Severity of authorization requests is always `INFO`, regardless of value.
- No notification channel — alerts exist only inside the app.

### C-5 · Celery tasks fail intermittently — ✅ done 2026-11-14 (T-05)

*New 2026-11-14.* Each task wraps its coroutine in `asyncio.run()` (`low_stock.py:13`,
`expiring_lots.py:13`, `cart_audit.py:10`) over the module-level async engine; pooled
asyncpg connections created in one loop are reused in the next →
`RuntimeError: … attached to a different loop`. Measured locally: 12 of 25 `low_stock`
runs failed. Stock alerts are generated unreliably; `POST /alerts/evaluate` (inline in the
API) works.

### C-6 · Alerts pile up — ✅ done 2026-11-14 (T-13)

*New 2026-11-14.* The dedup key includes the day and nothing closes earlier days' rows
(`resolve_stale_stock_alerts`, `alerta_repo.py:112-119`, only resolves products that
recovered). A product low for ten days holds ten pending alerts, all counted in the
sidebar badge. `VENCIMIENTO` rows are never resolved at all.

### C-7 · Expiry alerts collapse per product and stop on the expiry day — ✅ done 2026-11-14 (T-13)

*New 2026-11-14.* `expiring_lots.py:39-52` loops per lot but upserts per product: with two
expiring lots the later overwrites the earlier's text and severity, and with no
`ORDER BY` a CRITICAL lot can be replaced by a WARNING. The query requires
`fecha_vencimiento >= today` (`:34`), so from the day after expiry a lot is no longer
evaluated and its alert is never resolved — while FEFO keeps dispatching it (A-8).

### C-8 · Two definitions of "low", two severity rules — ✅ done 2026-11-14 (T-13)

*New 2026-11-14.* `producto_repo.find_low_stock` uses `stock_actual <= stock_minimo`;
`list_paginated(status="low")` adds `stock_actual > 0`. A zero-stock product is "out" in
the table but counted as "low" in `productosStockBajo`. `STOCK_MINIMO` is also written by
two places with duplicated severity logic (`low_stock.py` and
`dispatch_service._execute_dispatch`).

---

## D. Deferred income and authorization requests

The queue-and-replay mechanism works sequentially: operator submits → `*_PENDIENTE` alert
with a JSON snapshot → admin approves → `execute_from_payload` replays it with
`id_usuario_autoriza` recorded. Keep it; the gaps are around it.

### D-1 · Promote pending operations to a real table — ✅ done 2026-11-14 (T-29)

A pending ingress is `json.dumps(...)` inside `alertas_sistema.payload_json`: no schema, no
FK integrity, no queryability, no versioning, silent breakage if the payload shape changes
while rows are in flight.

- `solicitudes_pendientes` (tipo, estado, `id_usuario_solicitante`,
  `id_usuario_resolutor`, fechas, motivo) + typed line rows.
- The alert becomes a pointer to the request, not its storage.
- Migrate in-flight `payload_json` rows in the same migration.

### D-2 · Request lifecycle — ✅ done 2026-11-14 (T-23; edit-before-approval still open)

Missing: edit before approval, cancel by the author, auto-expiry of stale requests
(`cart_audit` is a natural home), and a rejection reason (T-07 adds the reason field and
storage; the UI to enter it is not scheduled).

### D-3 · Make approval atomic — ✅ done 2026-11-14 (T-07)

`alerts.approve_alert` calls `execute_from_payload` (`routers/alerts.py:121, 125`), which
**commits inside the service** (`ingress_service.py:203`, `dispatch_service.py:300`), and
only then `set_estado` + commit (`:127-128`). If the second commit fails, the operation is
applied and the request stays `PENDIENTE` — approve again and the stock moves twice.

### D-4 · Rescue dispatch approvals against stale lots — ✅ done 2026-11-14 (T-20, T-23)

`execute_from_payload` replays the exact `loteId`s snapshotted when the cart was built.
Reservations were released at request time, so those lots may be gone; approval then
throws `out_of_stock` and the admin has no path forward. Re-run FEFO at approval for any
line whose lots no longer cover it, show what changed, let the admin approve the
re-allocated version or reject. Depends on T-04's reservation model.

### D-5 · Concurrent approvals both execute; resolution is unrecorded — ✅ done 2026-11-14 (T-07)

*New 2026-11-14.* The "already processed" guard is a read of `estado`
(`routers/alerts.py:108-109`) and `set_estado` is an unconditional UPDATE
(`alerta_repo.py:105-110`): two concurrent approvals both pass and both execute.
`AlertaSistema` has no resolver column, no resolution timestamp and no `updated_at` — who
rejected a request is recorded nowhere. If the requester was deactivated meanwhile, the
Kardex row is silently attributed to the approver.

---

## E. Dashboard and reports

Real today: 4 KPI cards, the 30-day ingress/dispatch bar chart, the critical-stock panel
and the last-10-transactions table.

### E-1 · Wire or remove the fake controls — ✅ done 2026-11-14 (T-12)

`Dashboard.tsx:242-256` renders **Filtrar**, **Ordenar** and a `MoreHorizontal` icon
button with no `onClick`. `:166-169` renders a **Mensual / Diario** control from two
`<span>`s, with "Mensual" shown as selected while the chart is daily. The backend returns
exactly 30 days, so a monthly view is one or two bars — delete the toggle.

### E-2 · The dashboard polls a dead endpoint — ✅ done 2026-11-14 (T-06)

*Corrected 2026-11-14.* `Dashboard.tsx:100-104` polls `/dispatches?status=pending` every
30 s and `:113` adds its length to the badge. The August text said the badge
under-reports; **it does not**: `meta.unreadCount` already counts every unread
`PENDIENTE` alert of any type, authorization requests included. The dead query only ever
adds 0. Delete it — repointing it at pending alerts would double-count.

### E-3 · A dashboard for non-admins — ✅ done 2026-11-14 (T-26)

`Home` sends anyone not ADMIN to `/inventario`. Give OPERATOR a scoped landing page: their
pending requests (T-11 provides the data), today's activity, low-stock products.

### E-4 · Fix the dashboard aggregation — ✅ done 2026-11-14 (T-14, T-19)

`report_dashboard` calls `productos.list_paginated` three times (`reports.py:151-153`),
sums valuation in Python, counts inactive products in `totalProductos`, and `despachosMes`
counts Kardex rows (one per lot) rather than operations. Replace with SQL aggregates;
operation counting waits for A-4.

### E-5 · Zero-fill the chart — ✅ done 2026-11-14 (T-14)

`chartData` (`reports.py:201`) only contains days with movements, so the chart compresses
gaps.

### E-6 · Reports as a backend concern — ✅ done 2026-11-14 (T-14, T-27)

Every CSV export is built in the browser from already-fetched data. Caps: stock 500,
movements 500, valuation 1000, expiry uncapped; no pagination; no date filter on stock or
valuation. `/reports/movements` filters `type` in Python **after** the 500-row limit
(`reports.py:54-56`). `openpyxl` is declared and imported nowhere (the unused
`StreamingResponse` import was removed by T-01).

### E-7 · Page-level honesty — ✅ done 2026-11-14 (T-10, T-12)

*New 2026-11-14.*
- `Ingreso.tsx:14` (open to OPERATOR) calls the ADMIN-only `/reports/movements`; an
  operator always sees an empty history.
- `Inventario` shows create/edit/deactivate to every role (`:145-158, :233-249`); a
  VIEWER can run the whole ingress wizard and gets 403 at the end.
- `Kardex.tsx:34` sends no limit; the page silently shows 50 rows and computes the
  "period summary" from them.
- Dashboard downloads 500 movements every 30 s to render 10; "Stock crítico" lists any
  severity; `Reportes.tsx:254` calls a count including inactive products "activos".
- Configuración: PATCH errors discard the problem detail; rejected numeric values stay on
  screen; supplier email always edits as blank; contacto/teléfono cannot be cleared.

### E-8 · Kardex pagination is wrong — ✅ done 2026-11-14 (T-14, T-27)

*New 2026-11-14.* `kardex_repo.py:42-62` computes the opening balance at `from_dt` even
with a cursor, so page 2+ running balances are wrong; the cursor is
`fecha_movimiento > :cursor`, and all rows of a multi-lot dispatch share one timestamp, so
a page boundary inside a dispatch drops the rest of it. `routers/kardex.py:48-51` returns
no next cursor, and returns raw snake_case rows (an exception to the camelCase wire rule
the frontend depends on).

---

## F. Authorization detail

### F-1 · Lot-level detail before approving — ✅ done 2026-11-14 (T-23)

An `AlertRow` shows one sentence plus requester (`Alertas.tsx:92-94`) and request time
(`:97`). Missing: which lots, expiry per lot, unit costs, line and request totals, how
long it has been waiting, lines whose lots changed since the request (D-4) and lines that
would push a product under its minimum. All the data is in `payload_json`.

### F-2 · Reason and audit trail — ✅ done 2026-11-14 (T-07, T-23)

`reject` takes no body; neither approve nor reject records who resolved it or when. T-07
adds `id_usuario_resolutor`, `fecha_resolucion`, `motivo_resolucion`. Still unscheduled:
the reject-reason dialog, an authorization history view, and surfacing
`id_usuario_autoriza` in the Kardex table (populated, never displayed).

### F-3 · Partial approval — ⬜ P2 · not scheduled

Approval is all-or-nothing. For multi-line requests (B-1), allow approving some lines,
rejecting others, or reducing a quantity.

---

## G. UI system and frontend correctness

### G-1 · Install the animation layer — ✅ done 2026-11-14 (T-08)

*Corrected 2026-11-14.* No animation utility library is installed. The
`data-[state=open]:` **variant** is core Tailwind v4 and works; what compiles to nothing
is the **utilities** `animate-in`, `animate-out`, `slide-in-from-right(-4)`,
`slide-out-to-right` in `CartDrawer.tsx:162` and `Toast.tsx:42`. The drawer overlay has no
animation at all. `Toast` is plain state + `setTimeout`, not Radix, with no exit phase —
"animate out" is a lifecycle change, not a class fix. Use `tw-animate-css` (CSS-only,
loaded with `@import`, not `@plugin`).

### G-2 · Extract the table primitive — ✅ done 2026-11-14 (T-10, T-12, T-23, T-24)

*Corrected count.* Nine hand-rolled `<table>`s in six files: Dashboard, Ingreso,
Inventario, Kardex, Reportes (×4) and **Usuarios** (missing from the August list). Build
`<DataTable>` (columns, skeleton, empty, error, decimal-aware sort, filter, pagination)
and migrate.

### G-3 · Finish the component library — ✅ done 2026-11-14 (T-08, T-10, T-25)

- `ui/Select.tsx` is imported by nothing (and is `h-10` with no chevron); raw `<select>`
  everywhere. `inputCls` is declared only in `Inventario.tsx:52` (and locally in
  Configuracion); the rest inline the string.
- Of the installed Radix packages only `react-dialog` and `react-tabs` are imported; ten
  others plus `class-variance-authority` and `date-fns` are unused.
- Tokens: the `@theme` radius tokens and `--tracking-wide` are live; the eight `@theme
  --color-*` tokens are unused and `--font-family-sans` is in the wrong v4 namespace. All
  colour goes through `:root` HSL channels in ~150 places. `.app-control` is unused.
- Dead code: `stockStatusChip` duplicated in two pages, the `*_PENDIENTE` branch in
  `StatusChip`, `Modal`'s `size` prop, `Button`'s `destructive` variant.

### G-4 · Responsive and accessible — ✅ done 2026-11-14 (T-25: mobile nav, focus rings, aria, axe clean on Login/Inventario/Despacho/Alertas)

Fixed `w-60` sidebar with no mobile collapse; most tables lack a horizontal scroll
container; full-screen modals on every viewport; no focus-visible pass, no `aria-live` on
toasts, no keyboard path through the wizard; no confirmation on destructive actions;
hover-only action buttons in Configuración.

### G-5 · Loading and error states — ✅ done 2026-11-14 (T-10, T-12)

*Corrected 2026-11-14.* `isError` appears nowhere. "Cargando…" in a cell exists in
Inventario, Ingreso and Kardex; Reportes shows the *empty* text while loading and
valuation shows "Cargando…" forever on error; Usuarios and the Dashboard table show the
empty text while loading. Kardex renders an error for its product selector only. Every
other query failure renders as "no data".

### G-6 · Session handling logs users out and leaks state — ✅ done 2026-11-14 (T-18, T-24)

*New 2026-11-14.*
- `lib/api.ts:112-115` refreshes once **per failed request**, with no shared in-flight
  promise. The backend rotates refresh tokens and revokes the whole family on reuse
  (`auth_service.py:50-55`). With several requests in flight when the access token
  expires, the second refresh reuses the rotated token and the user is logged out —
  roughly every 30 minutes on the Dashboard.
- Logout (`Sidebar.tsx:100` → `authStore.ts:31`) never calls `POST /auth/logout` (the
  refresh token stays valid 7 days) and clears neither the cart store nor the query
  cache; the next user in the tab inherits the cart.
- `GET /auth/me` is never called, so a role change shows only after re-login.

### G-7 · Money becomes a float on the client — ✅ done 2026-11-14 (T-10, T-12, T-17, T-18)

*New 2026-11-14.* The wire carries decimal strings correctly, but `currency()` itself
calls `parseFloat` (`lib/formatters.ts:3-4`); CartDrawer, ProductDispatchDialog, Despacho,
Dashboard and Kardex parse costs to numbers; the wizard does float arithmetic and posts
costs as JSON numbers. Clean today: Inventario, Ingreso, Reportes (including CSV).

### G-8 · Usable at volume and on phones — ✅ done 2026-11-15 (T-34…T-39)

Measured on 2026-11-15 (Playwright on every route at 390 and 768 px, plus a 5,000-product
/ 50,000-movement / 2,000-request seed): lists truncated silently (Reportes 500 rows,
Valorización's "Valor total inventario" summed only the first 1,000 products, Alertas 100
per tab, Usuarios 50, Kardex picker first 200, Despacho picker first 50); every table was
600–950 px wide on a phone; touch targets down to 13 px; 14 px inputs zoomed on iOS; no
manifest. Now: every list continues by cursor or page with real totals, valuation is
aggregated over the whole set, remote search pickers, phone cards for every table,
44 px touch targets and 16 px phone inputs, primary actions pinned even at keyboard
height, readable lot labels, installable from the browser (no offline mode).

---

## X. Cross-cutting

### X-1 · Tests — ✅ done 2026-11-15

401 pytest tests against an isolated `stocklisto_test` database (dispatch, approval
replay, locking and concurrency through `two_sessions`, tasks, migrations, list paging)
and 156 vitest tests. A scale seed (`app.devtools.seed_scale`) backs volume checks. Still
unenforced in CI — see X-6.

### X-2 · mypy contract — ✅ / 🟡 drifted · T-15

T-01 replaced the never-satisfied `strict = true` with an enumerated, achievable set and
reached 0 errors. It has since **drifted to 8 errors** on a fresh image build, because dev
dependencies have no upper bounds and no lockfile exists: mypy 2.4 and redis-py 8 turn five
`# type: ignore[misc]` into unused-ignore errors and surface three `date | None` misuses.

### X-3 · Repo hygiene — ✅ mostly

- ✅ `.gitignore` excepts the four docs; the empty root `package-lock.json` is gone; both
  `.dockerignore`s exist.
- ✅ The migration filename/revision mismatch is fixed (T-01).
- 🟡 Leftovers: an empty untracked `infra/nginx/default.conf/` directory (Docker artefact
  of the old bind mount); a stale gitignored `frontend/dist/`; `backend/alembic.ini` has a
  hardcoded `sqlalchemy.url` nothing reads; host `frontend/node_modules` is from the T-03
  branch.
- 🟡 Three commits carry `Claude-Session:` trailers, which `CLAUDE.md` now forbids.

### X-4 · Documentation drift — ✅ resolved 2026-11-14

Docs re-verified against the code; the August set was committed in `9429be6` *after*
T-01's code change and so already described the pre-T-01 state. Four docs remain, each
with a distinct job (`README.md` operations, `CLAUDE.md` repo contract, `FUTURE.md` this
backlog, `plan.md` execution board).

### X-5 · Docker standardization — ✅ resolved 2026-08-18, with gaps · T-15

Both stacks run end to end; one-shot `migrate`; single nginx config; lockfile-based
frontend build. Gaps found 2026-11-14:
- `backend/tests/` and `pyproject.toml` are baked, not mounted — local test runs use a
  stale copy until `--build`.
- The four backend services build separate images; `--build api` leaves the others stale.
- `docker-compose.prod.yml` enforces only the two passwords; `JWT_SECRET` falls back to
  `"change-me"` and the admin password to `Admin1234!`. Production also serves Swagger.
- `backend/Dockerfile` copies `app/` before `pip install`, so every code change
  reinstalls all dependencies.
- uvicorn runs behind nginx without `--forwarded-allow-ips`; every client appears as the
  nginx IP (matters once rate limiting works, X-7).
- Local `DEBUG=true` turns on SQL echo, flooding `api`/`worker` logs.

### X-6 · CI is disabled — 🔴 P0 · human action + T-15

*New 2026-11-14.* **GitHub Actions is disabled at the repository level**
(`{"enabled": false}`). The workflow has run exactly once, on 2026-06-01 (failed at
`ruff`). PRs #1 and #2 merged with zero checks; `main` has no branch protection. T-02's
"CI green" criterion was never met. `ci.yml` also lacks an `npm run lint` step. Only the
repository owner can re-enable Actions and protect `main`.

### X-7 · Rate limiting is not enforced — ✅ done 2026-11-14 (T-06)

*New 2026-11-14.* `main.py:29` builds a slowapi `Limiter` with `300/minute` and `:64`
stores it on `app.state`, but `SlowAPIMiddleware` is never added and no route is
decorated; `routers/auth.py:17` builds a second unused one. `/auth/login` accepts
unlimited attempts. Docs claimed otherwise.

### X-8 · Request-validation errors are not RFC 7807 — ✅ done 2026-11-14 (T-06)

*New 2026-11-14.* No `RequestValidationError` handler, so Pydantic 422s ship FastAPI's
`{"detail": [...]}` with no `type` — including the ingress cost-exclusivity rule. The
frontend's "branch on `problem.type`" contract does not hold for them.

### X-9 · User-management integrity — ✅ done 2026-11-14 (T-24, T-22)

*New 2026-11-14.* `rol` is a free string on create/update (`routers/users.py:21, 26`);
duplicate email, duplicate category name and an unknown `idCategoria` on product PATCH
return 500 instead of a problem; an admin can deactivate or demote themselves or the last
admin. OPERATOR can create and edit products — including `stock_minimo` — directly, with
no queue (`routers/products.py:41, 65`); decide whether that is intended.

---

## Suggested order

Every item above is done except what only the owner can unblock:

1. **Email notifications** — the owner configures SMTP; hooks are the `AUTOAPROBACION`
   alert and the request alerts, and the hidden `alertas*Pendiente` switches then become
   "notify on new request".
2. **X-6 CI** — re-enable GitHub Actions once the software is in use; `ci.yml` is ready.
