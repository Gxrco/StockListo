# StockListo

Sistema de gestión de inventarios transaccional con Kardex, control por lotes y
autorizaciones por rol.

**FastAPI · PostgreSQL 16 · Redis 7 · Celery · React 18 · Vite · Tailwind 4**

La idea del producto es **control de inventario sin bloqueos duros**: cualquier usuario
autorizado puede registrar una entrada o pedir una salida. Si el rol no alcanza para
ejecutarla directamente, la operación no se rechaza — se convierte en una **solicitud
pendiente** que un ADMIN aprueba o rechaza.

---

## Índice

- [Requisitos](#requisitos)
- [Arranque local](#arranque-local)
- [Arranque en producción](#arranque-en-producción)
- [Variables de entorno](#variables-de-entorno)
- [Comandos habituales](#comandos-habituales)
- [Desarrollo nativo (sin Docker)](#desarrollo-nativo-sin-docker)
- [Arquitectura](#arquitectura)
- [Modelo de datos](#modelo-de-datos)
- [Flujos de negocio](#flujos-de-negocio)
- [Roles y permisos](#roles-y-permisos)
- [Migraciones](#migraciones)
- [Estado del proyecto](#estado-del-proyecto)
- [Solución de problemas](#solución-de-problemas)
- [Mapa de documentación](#mapa-de-documentación)

---

## Requisitos

| Herramienta | Versión | Para qué |
|---|---|---|
| Docker Engine | 24+ | Los dos stacks |
| Docker Compose | v2 | `docker compose`, no `docker-compose` |
| Node.js | 20+ | Desarrollo nativo y comandos de calidad del frontend en el host |
| Python | 3.12 | Solo para desarrollo nativo |

Puertos que ocupa el stack local: `5173`, `8000`, `5432`, `6379`. Todos son
configurables en `infra/.env`.

---

## Arranque local

Hay **un solo** compose de desarrollo: `infra/docker-compose.yml`. Monta el código
fuente y recarga en caliente — no hay paso de build manual del frontend.

```bash
git clone <repo-url> && cd StockListo

cp infra/.env.example infra/.env
# Los valores por defecto sirven tal cual para local.

docker compose -f infra/docker-compose.yml --env-file infra/.env up -d --build
```

Espera ~30 s a que las migraciones corran y abre:

| URL | Qué es |
|---|---|
| http://localhost:5173 | La aplicación (Vite, con HMR) |
| http://localhost:8000/api/docs | Swagger UI |
| http://localhost:8000/health | Healthcheck |
| `localhost:5432` | PostgreSQL, expuesto para `psql` |
| `localhost:6379` | Redis, expuesto para `redis-cli` |

**Credenciales iniciales:** `admin@stocklisto.dev` / `Admin1234!`
(la crea la migración `0002_seed_admin` leyendo `BOOTSTRAP_ADMIN_PASSWORD`).

### Qué recarga solo y qué no

| Cambias | Qué hacer |
|---|---|
| `backend/app/**.py` | Nada. `uvicorn --reload` lo detecta. |
| `frontend/src/**` | Nada. HMR de Vite. |
| `backend/tests/**` | No está montado: queda horneado por `COPY . .`. `dcl up -d --build api` antes de `dcl exec api pytest`. |
| `backend/pyproject.toml` (secciones `[tool.*]`: ruff/mypy/pytest) | No está montado: `dcl up -d --build api` antes de ejecutar `ruff`, `mypy` o `pytest` en la API. |
| `backend/pyproject.toml` (dependencias) | `up -d --build api worker beat migrate` |
| `frontend/package.json` y demás archivos fuera de los montajes | `up -d --build web`. Solo se montan `src`, `index.html`, `vite.config.ts` y `tsconfig.json`. |
| Un archivo de migración | `docker compose -f infra/docker-compose.yml run --rm migrate` |
| `infra/.env` | `up -d` (recrea los contenedores) |

En el backend solo se montan `backend/app` y `backend/alembic`; el resto queda
horneado en la imagen. Los alias `dcl` y `dcp` se definen en «Comandos habituales».

Las tareas Celery (`worker`, `beat`) también montan el código y se reinician con el
contenedor, pero **no** tienen autorecarga: tras tocar `backend/app/tasks/**` haz
`docker compose -f infra/docker-compose.yml restart worker beat`.

---

## Arranque en producción

`infra/docker-compose.prod.yml` hornea todo dentro de las imágenes. Nada se monta
desde el host, así que un despliegue es literalmente `up -d --build`.

```bash
cp infra/.env.example infra/.env
```

Edita `infra/.env` y cambia **obligatoriamente los cinco valores a mano**:

```bash
POSTGRES_PASSWORD=<contraseña fuerte>
REDIS_PASSWORD=<contraseña fuerte>
JWT_SECRET=$(openssl rand -hex 32)
BOOTSTRAP_ADMIN_PASSWORD=<contraseña fuerte>
CORS_ORIGINS=https://tu-dominio.com
```

```bash
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env up -d --build
```

Compose solo exige `POSTGRES_PASSWORD` y `REDIS_PASSWORD` con `:?`: rechaza
valores ausentes o vacíos, pero acepta los placeholders no vacíos de `.env.example`.
Nada comprueba `JWT_SECRET` ni `BOOTSTRAP_ADMIN_PASSWORD`; si faltan, el backend usa
`change-me` y `Admin1234!`, respectivamente. Copiar la plantilla no activa la guarda
ni sustituye la revisión manual de los cinco valores.

La app queda en `http://<host>:${HTTP_PORT:-80}`.
Swagger (`/api/docs`) y ReDoc (`/api/redoc`) también son accesibles en producción:
FastAPI los registra siempre y nginx redirige todo `/api/` a la API.

### Diferencias con local

| | Local | Producción |
|---|---|---|
| Frontend | Vite dev server, `:5173` | nginx sirviendo el build, `:80` |
| Código | Bind mount desde el host | Horneado en la imagen |
| Puertos publicados | `5173`, `8000`, `5432`, `6379` | Solo `HTTP_PORT` |
| Usuario del backend | root | `stocklisto`, no privilegiado |
| Redis | Sin contraseña | `requirepass` obligatorio |
| Secretos faltantes | Usa defaults | Solo falla por `POSTGRES_PASSWORD` / `REDIS_PASSWORD` ausentes o vacíos; acepta placeholders y no valida JWT ni contraseña del admin |
| API | `--reload`, 1 proceso | `--workers ${API_WORKERS:-2}` |
| Logs | Sin límite | Rotados, 10 MB × 3 |

`docker-compose.prod.yml` habla HTTP plano a propósito. Pon TLS delante (un proxy
inverso o un balanceador que termine HTTPS).

### Migraciones en el despliegue

Ambos stacks tienen un servicio **`migrate`** de un solo uso que corre
`alembic upgrade head` y termina. `api`, `worker` y `beat` esperan a que salga con
código 0 (`service_completed_successfully`).

Esto significa dos cosas: ninguna réplica compite por aplicar migraciones, y **una
migración fallida tumba el despliegue** en vez de dejar la API contra un esquema
viejo. Es deliberado.

---

## Variables de entorno

Un solo archivo, `infra/.env`, sirve a los dos stacks. La plantilla comentada está en
`infra/.env.example`.

| Variable | Default | Notas |
|---|---|---|
| `POSTGRES_USER` / `POSTGRES_DB` | `stocklisto` | |
| `POSTGRES_PASSWORD` | `stocklisto` | **Obligatoria en prod** |
| `REDIS_PASSWORD` | `stocklisto-redis-change-me` | Sin efecto en local. **Obligatoria en prod** |
| `JWT_SECRET` | placeholder | `openssl rand -hex 32` |
| `JWT_ACCESS_TTL_MIN` | `30` | Vida del access token |
| `JWT_REFRESH_TTL_DAYS` | `7` | Vida del refresh token |
| `CORS_ORIGINS` | `http://localhost:5173,http://localhost:8000` | Separadas por coma |
| `STOCK_LOCK_TTL_SEC` | `900` | TTL del carrito en Redis |
| `BOOTSTRAP_ADMIN_PASSWORD` | `Admin1234!` | Solo se lee en `0002_seed_admin` |
| `CURRENCY_SYMBOL` | `Q` | El backend la declara pero no la lee. El frontend usa `VITE_CURRENCY_SYMBOL` (default `Q`), que ningún compose ni `.env.example` establece. |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | vacío | Solo activa `FastAPIInstrumentor.instrument_app`; no hay exporter ni `TracerProvider` configurados, así que establecerla actualmente no tiene efecto visible. |
| `DEBUG` | `false` (backend) | Ambos compose la fuerzan: `true` en local, `false` en prod; `.env` no la cambia en Docker. En ejecución nativa activa el SQL echo de SQLAlchemy (y el logging de depuración). |
| `VITE_API_PROXY_TARGET` / `VITE_USE_POLLING` | `http://localhost:8000` / desactivado | El compose local las fija a `http://api:8000` / `1` para el proxy y el polling de Vite. |
| `WEB_PORT` / `API_PORT` / `POSTGRES_PORT` / `REDIS_PORT` | `5173` / `8000` / `5432` / `6379` | Solo local |
| `HTTP_PORT` / `API_WORKERS` / `CELERY_CONCURRENCY` | `80` / `2` / `4` | Solo prod |
| `DISPATCH_AUTH_THRESHOLD_UNITS` / `_AMOUNT` | `500` / `10000.00` | ⚠️ Declaradas, **ningún servicio las lee** — ver `plan.md` § T-05 (tareas) / § T-09 (servicios) |

`DATABASE_URL` y `REDIS_URL` **no** están en `.env` a propósito: cada compose las
deriva de las variables de arriba, porque el hostname y la contraseña de Redis
difieren entre local y producción. Ponerlas en `.env` era la causa de que el stack de
producción arrancara apuntando al Redis equivocado.

---

## Comandos habituales

Todos asumen que estás en la raíz del repositorio.

```bash
# Alias cómodo para no repetir las banderas
alias dcl='docker compose -f infra/docker-compose.yml --env-file infra/.env'
alias dcp='docker compose -f infra/docker-compose.prod.yml --env-file infra/.env'
```

```bash
# Ciclo de vida
dcl up -d --build          # levantar (o aplicar cambios de dependencias)
dcl ps                     # estado de los servicios
dcl down                   # parar, conservando los datos
dcl down -v                # parar y BORRAR la base de datos y Redis

# Logs
dcl logs -f api
dcl logs -f worker beat
dcl logs migrate           # por qué falló una migración

# Shells
dcl exec api bash
dcl exec db psql -U stocklisto -d stocklisto
dcl exec redis redis-cli

# Migraciones
dcl run --rm migrate                                    # aplicar pendientes
dcl exec api alembic revision --autogenerate -m "desc"  # crear una nueva
dcl exec api alembic downgrade -1                       # revertir una
dcl exec api alembic current                            # revisión aplicada

# Calidad (dentro del contenedor dev, que ya trae las herramientas)
dcl exec api ruff check .
dcl exec api ruff format .
dcl exec api mypy app
dcl exec api pytest
```

`dcl exec api pytest` ejecuta las pruebas horneadas en la imagen: tras editar
`backend/tests/` o su configuración, ejecuta `dcl up -d --build api`. Usa la base de
desarrollo `stocklisto` (salvo que cambies `POSTGRES_DB`), con sus filas existentes
visibles. Cada prueba que accede a la BD usa una transacción externa que se revierte
al terminar; sus escrituras no persisten, aunque el servicio haga `commit`.

Calidad del frontend, en el host con **Node.js 20+**, desde `frontend/`:

```bash
cd frontend
npm ci
npm run typecheck
npm run lint
npm test
```

---

## Desarrollo nativo (sin Docker)

Útil para depurar con breakpoints. Levanta solo la infraestructura en Docker y corre
la aplicación en el host.

```bash
docker compose -f infra/docker-compose.yml --env-file infra/.env up -d db redis
```

**Backend:**

```bash
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -e ".[dev]"

export DATABASE_URL="postgresql+asyncpg://stocklisto:stocklisto@localhost:5432/stocklisto"
export REDIS_URL="redis://localhost:6379/0"
export JWT_SECRET="dev-secret"

alembic upgrade head
uvicorn app.main:app --reload --port 8000
```

**Frontend:**

```bash
cd frontend
npm install
npm run dev     # :5173, proxy /api → localhost:8000
```

Nota: `localhost` funciona aquí porque el compose local publica los puertos de `db` y
`redis`. Dentro de Docker los hostnames son `db` y `redis`.

---

## Arquitectura

```
backend/
  app/
    api/v1/routers/   Capa HTTP — validación y serialización, sin lógica de negocio
    services/         auth_service, ingress_service, dispatch_service
    repositories/     Consultas SQLAlchemy async (Repository Pattern)
    models/           ORM: Producto, Lote, MovimientoKardex, AlertaSistema, ...
    schemas/          DTOs Pydantic (CamelModel → camelCase en el cable)
    db/               Session factory async + AsyncUnitOfWork
    core/             config, JWT + argon2, RFC 7807, structlog
    tasks/            Celery: low_stock, expiring_lots, cart_audit
    main.py           App factory, middleware, exception handlers
  tests/              pytest: conftest.py + api/ + services/
  alembic/            Migraciones versionadas
  Dockerfile          Multi-stage: target `dev` y target `runtime`

frontend/
  src/
    pages/            Login, Dashboard, Inventario, Ingreso, Despacho, Kardex,
                      Alertas, Reportes, Usuarios, Configuracion
    components/       ingress/, dispatch/, layout/, ui/
    stores/           Zustand: auth (localStorage), cart (sessionStorage), alerts
    lib/              Cliente API (auto-refresh en 401 + parseo RFC 7807), formatters
    routes.tsx        React Router + RequireAuth / RequireRole
  nginx.conf          Config de nginx para el target `runtime`
  Dockerfile          Multi-stage: `dev` (Vite) y `runtime` (nginx)

infra/
  docker-compose.yml       LOCAL — hot reload
  docker-compose.prod.yml  PRODUCCIÓN — todo horneado
  .env.example             Plantilla única para ambos
  init.sql                 Extensiones pg_trgm + uuid-ossp

.github/workflows/ci.yml   Workflow de calidad de backend y frontend
```

### Patrones en uso

- **Unit of Work** (`db/uow.py`) — una `AsyncSession` con todos los repositorios,
  abierta por request con `async with AsyncUnitOfWork() as uow`.
- **Repository Pattern** — sin SQL crudo en los routers. Una excepción por diseño: la
  consulta de saldo acumulado del Kardex usa `text()` con CTE + window function.
- **Kardex append-only** — `movimientos_kardex` nunca se actualiza ni se borra. Las
  correcciones son filas nuevas.
- **RFC 7807** — todos los errores pasan por `core/problems.py`. El frontend ramifica
  sobre `problem.type`.
- **Carrito en Redis** — los carritos de despacho viven solo en Redis
  (`cart:{id}:meta`, `cart:{id}:items`) con TTL `STOCK_LOCK_TTL_SEC`. No hay tabla.

---

## Modelo de datos

| Entidad | Notas |
|---|---|
| **Producto** | `codigo` único, `stock_actual` y `costo_promedio_ponderado` materializados por los servicios dentro de la UoW. `id_categoria` obligatoria. |
| **Lote** | Una fila por ingreso. `cantidad_inicial`, `cantidad_actual`, `unidades_por_caja`, `costo_total`, `costo_unitario`, `fecha_vencimiento`, `numero_factura`. `CHECK (0 <= cantidad_actual <= cantidad_inicial)`. |
| **MovimientoKardex** | Append-only. `tipo` ∈ `INGRESO`, `DESPACHO`. `cantidad` con signo, `saldo_post_movimiento`, `id_usuario`, `id_usuario_autoriza`, `referencia`. |
| **AlertaSistema** | Dos cosas en una tabla: alertas de sistema (`STOCK_MINIMO`, `VENCIMIENTO`, generadas por Celery) y solicitudes de autorización (`INGRESO_PENDIENTE`, `DESPACHO_PENDIENTE`, con la operación completa en `payload_json`). |
| **ConfiguracionSistema** | Fila única. ⚠️ Se escribe pero **nadie la lee** — ver `plan.md` § T-05 / § T-09. |

El dominio está en español (`producto`, `lote`, `despacho`, `cantidad`) y se mantiene
así. El cable es camelCase; Python es snake_case.

---

## Flujos de negocio

### Ingreso — `POST /api/v1/stock-ingress`

Entra `(cantidadCajas, unidadesPorCaja)` más **exactamente uno** de `costoTotal` o
`costoUnitario`; el servicio deriva el otro. El stock se guarda siempre en unidades
base (`cantidadCajas × unidadesPorCaja`).

- **ADMIN** → ejecuta ya: crea `Lote`, añade fila `INGRESO` al Kardex, recalcula el
  costo promedio ponderado y sube `stock_actual`.
- **Otro rol** → no toca stock. Crea una alerta `INGRESO_PENDIENTE` con la petición
  completa en `payload_json`. Responde `{"requiresAuthorization": true, "alertaId": …}`.

Una petición = un producto = un lote. No hay ingreso multilínea por factura todavía.

### Despacho — carrito en Redis

1. `POST /dispatch-carts` crea el carrito.
2. `POST /dispatch-carts/{id}/items` reparte la cantidad entre los lotes activos en
   orden **FEFO** (`fecha_vencimiento ASC NULLS LAST, fecha_ingreso ASC`). El reparto
   es automático; el usuario no elige el lote.
3. `POST /dispatch-carts/{id}/checkout`:
   - **ADMIN** → descuenta cada lote y el producto, añade una fila `DESPACHO` por lote
     (cantidad negativa) y reevalúa las alertas `STOCK_MINIMO`.
   - **Otro rol** → crea una alerta `DESPACHO_PENDIENTE` con la foto del carrito y
     libera el carrito. El stock no se toca hasta la aprobación.

### Autorización — `POST /api/v1/alerts/{id}/approve|reject`

Solo ADMIN. Aprobar lee `payload_json` y llama a `IngressService.execute_from_payload`
o `DispatchService.execute_from_payload` con el id del aprobador (queda en
`id_usuario_autoriza`), y luego marca la alerta como `APROBADA`.

### Alertas — Celery Beat

| Tarea | Frecuencia | Qué hace |
|---|---|---|
| `low_stock.evaluate_low_stock` | 300 s | `STOCK_MINIMO` cuando `stock_actual <= stock_minimo`; `CRITICAL` bajo el 50 % |
| `expiring_lots.evaluate_expiring_lots` | Diaria 06:00 UTC | `VENCIMIENTO` para lotes a ≤30 días (fijo en código); `CRITICAL` a ≤7 |
| `cart_audit.audit_expired_carts` | 60 s | Solo escribe una línea de log |

`POST /alerts/evaluate` corre ambas evaluaciones al momento, para probar a mano.

---

## Roles y permisos

| Ruta | ADMIN | OPERATOR | VIEWER |
|---|---|---|---|
| `/` Dashboard | ✅ | → `/inventario` | → `/inventario` |
| `/inventario`, `/kardex` | ✅ | ✅ | ✅ |
| `/ingreso`, `/despacho` | ✅ | ✅ (encolado) | ❌ |
| `/alertas`, `/reportes`, `/usuarios`, `/configuracion` | ✅ | ❌ | ❌ |

- **ADMIN** — todo, incluida la aprobación de solicitudes.
- **OPERATOR** — ingreso y despacho, ambos encolados para aprobación; también crea
  y edita productos directamente (`POST /products`, `PATCH /products/{id}`).
- **VIEWER** — solo lectura.

`RequireRole` en el frontend lee el store de Zustand persistido: es una guarda de UX,
**no** un límite de seguridad. La autorización real la impone `require_role(...)` en
el backend.

**Auth:** JWT de acceso (`JWT_ACCESS_TTL_MIN`, 30 min) + refresh (7 días, `jti`
guardado hasheado). `get_current_user` relee el usuario de la BD en cada request y
rechaza cuentas desactivadas. Contraseñas con argon2id.

⚠️ No hay rate limiting efectivo, tampoco en `/auth/login`: `main.py` crea un
`Limiter` con `default_limits=["300/minute"]` y lo guarda en `app.state`, pero no
añade `SlowAPIMiddleware` ni hay rutas con `@limiter.limit`. Pendiente: ver `FUTURE.md`.

---

## Migraciones

Cadena actual: `0001` → `0002` → `0003` (`update_admin_email`) → `0004_auth_alerts` →
`0005_system_config`.

⚠️ Revisa a mano cada `alembic revision --autogenerate`: los nombres de índices de
los modelos y las migraciones difieren, así que puede proponer cambios de índices
ajenos a la modificación que intentas hacer.

---

## Estado del proyecto

El código funciona para el camino feliz, pero hay desviaciones reales entre lo que la
UI promete y lo que el backend hace. Estado revisado al **2026-11-14**:

1. **La reserva de stock no reserva.** `LOCK_KEY` incluye el id del carrito
   (`lock:lote:{lote_id}:cart:{cart_id}`), así que dos carritos sobre el mismo lote
   generan claves distintas y ambos `SET NX` tienen éxito. No hay `SELECT … FOR UPDATE`
   en ninguna parte.
2. **`configuracion_sistema` es de solo escritura.** La tabla, los endpoints
   `/api/v1/config` y las pestañas de Configuración → Alertas / Autorizaciones guardan
   nueve ajustes que **ningún servicio ni tarea lee**. Cada interruptor de esa pantalla
   miente.
3. **Calidad y CI** (medido el 2026-11-14 con el stack reconstruido):
   - Backend: `ruff` limpio; `pytest` 18 pruebas en verde (cobertura 60 %); `mypy`
     limpio con las versiones de agosto pero **8 errores** con las que instala hoy un
     build nuevo (mypy 2.4, redis-py 8), porque las dependencias de desarrollo no están
     fijadas.
   - Frontend en `main`: `npm run lint` falla (no hay config de ESLint) y `npm test`
     falla (no hay pruebas). La rama local `task/T-03-frontend-test-harness` lo
     resuelve (13 pruebas, lint en verde), pero **nunca se subió**.
   - CI: **GitHub Actions está deshabilitado en el repositorio**. El workflow se ha
     ejecutado una sola vez (2026-06-01, fallido); los PR #1 y #2 se fusionaron sin
     ningún check, y `main` no tiene protección de rama.
4. **Las tareas de alertas fallan la mitad de las veces.** Cada ejecución de
   `low_stock` llama a `asyncio.run` sobre el motor async global, y las conexiones del
   pool cruzan event loops: `RuntimeError: ... attached to a different loop`. El
   2026-11-14 el log del worker mostraba 12 de 25 ejecuciones fallidas. Comprueba con
   `dcl logs worker`; `POST /api/v1/alerts/evaluate` corre la evaluación de forma fiable.

El inventario completo con veredicto por funcionalidad está en **`FUTURE.md`**. El
tablero ejecutable, troceado en tareas aisladas, está en **`plan.md`**.

---

## Solución de problemas

**El frontend no carga en :5173**
`dcl logs -f web`. Si Vite arrancó pero el navegador no conecta, verifica que el
comando lleve `--host 0.0.0.0` (el compose ya lo pone). Vite escucha dentro del
contenedor; sin esa bandera solo acepta conexiones internas.

**Los cambios del frontend no se reflejan**
Docker Desktop no entrega eventos de archivo de forma fiable. El compose ya activa
polling vía `VITE_USE_POLLING=1`. Si aun así no recarga, `dcl restart web`.

**Los cambios del backend no se reflejan**
`uvicorn --reload` solo vigila `/app`. Solo `backend/app` y `backend/alembic` están
montados: `backend/tests/` y `pyproject.toml` están horneados; cambiarlos exige
`dcl up -d --build api` antes de ejecutar las pruebas o las herramientas de calidad.

**Las alertas de stock bajo no aparecen**
Consulta `dcl logs worker`: `low_stock` crea un event loop por ejecución con
`asyncio.run` y reutiliza el motor async global, lo que puede causar
`RuntimeError: ... attached to a different loop`. Como alternativa manual, un ADMIN
puede llamar a `POST /api/v1/alerts/evaluate`: ejecuta la evaluación directamente
en el proceso de la API.

**`migrate` falla y nada arranca**
Es el comportamiento esperado. `dcl logs migrate` para ver el error. Tras arreglarlo,
`dcl up -d`.

**El stack de producción no arranca: `REDIS_PASSWORD is required`**
`infra/.env` no tiene `REDIS_PASSWORD`. Cópiala desde `infra/.env.example`. Producción
falla en vez de usar un default a propósito.

**El build de la imagen tarda muchísimo / se queda sin espacio**
Comprueba que existan `backend/.dockerignore` y `frontend/.dockerignore`. Sin ellos el
contexto arrastra `backend/.venv` (285 MB de binarios de macOS) y
`frontend/node_modules`, que además rompen esbuild dentro de la imagen.

**«El carrito expiró»**
Venció el TTL del carrito en Redis (`STOCK_LOCK_TTL_SEC`). El frontend recrea el
carrito automáticamente al recibir `not_found`; hay que volver a añadir los ítems.

**Puerto ocupado**
Cambia `WEB_PORT`, `API_PORT`, `POSTGRES_PORT` o `REDIS_PORT` en `infra/.env` y
`dcl up -d`.

**Empezar de cero**
`dcl down -v && dcl up -d --build` — borra la base de datos y Redis, y vuelve a correr
las migraciones y el seed del admin.

---

## Mapa de documentación

| Archivo | Para quién | Qué contiene |
|---|---|---|
| **`README.md`** | Personas | Este archivo. Cómo levantar, configurar y operar el sistema. Fuente única de operación. |
| **`CLAUDE.md`** | Agentes | Contrato del repositorio: patrones, convenciones y desviaciones conocidas del diseño. |
| **`FUTURE.md`** | Ambos | Backlog con veredicto (✅ 🟡 🔴 ⬜) por funcionalidad. Qué falta o está roto. |
| **`plan.md`** | Agentes | Tablero ejecutable: tareas aisladas con dueño de archivos, para trabajar en paralelo sin colisionar. |

Cualquier otro `.md` que encuentres es histórico y no debería existir: la
documentación operativa vive aquí.
