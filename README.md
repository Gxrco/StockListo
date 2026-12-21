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
| `backend/tests/**` | Está montado: `dcl exec api pytest` usa los cambios al momento. |
| `backend/pyproject.toml` (secciones `[tool.*]`: ruff/mypy/pytest) | Está horneado: `dcl up -d --build` antes de ejecutar las herramientas. |
| `backend/pyproject.toml` (dependencias) | `up -d --build api worker beat migrate` |
| `frontend/package.json` y demás archivos fuera de los montajes | `up -d --build web`. Solo se montan `src`, `index.html`, `vite.config.ts` y `tsconfig.json`. |
| Un archivo de migración | `docker compose -f infra/docker-compose.yml run --rm migrate` |
| `infra/.env` | `up -d` (recrea los contenedores) |

En el backend se montan `backend/app`, `backend/alembic` y `backend/tests`; el resto queda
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

Compose exige los cuatro secretos (`POSTGRES_PASSWORD`, `REDIS_PASSWORD`,
`JWT_SECRET`, `BOOTSTRAP_ADMIN_PASSWORD`): si alguno falta o está vacío, el stack
no arranca. Los placeholders no vacíos de `.env.example` **no se detectan**;
copiar la plantilla no sustituye la revisión manual de secretos y `CORS_ORIGINS`.

La app queda en `http://<host>:${HTTP_PORT:-80}`.
Swagger (`/api/docs`), ReDoc (`/api/redoc`) y `/api/openapi.json` están **apagados en
producción** (`API_DOCS_ENABLED: "false"` en el compose; responden 404). Para verlos,
usa el stack local o cambia esa variable.

### Diferencias con local

| | Local | Producción |
|---|---|---|
| Frontend | Vite dev server, `:5173` | nginx sirviendo el build, `:80` |
| Código | Bind mount desde el host | Horneado en la imagen |
| Puertos publicados | `5173`, `8000`, `5432`, `6379` | Solo `HTTP_PORT` |
| Usuario del backend | root | `stocklisto`, no privilegiado |
| Redis | Sin contraseña | `requirepass` obligatorio |
| Secretos faltantes | Usa defaults | Falla si falta o está vacío cualquiera de los cuatro secretos; acepta placeholders |
| API | `--reload`, 1 proceso | `--workers ${API_WORKERS:-2}` |
| Logs | Sin límite | Rotados, 10 MB × 3 |

`docker-compose.prod.yml` habla HTTP plano a propósito. Pon TLS delante (un proxy
inverso o un balanceador que termine HTTPS). La API corre con `--proxy-headers
--forwarded-allow-ips '*'`: solo es alcanzable desde la red interna de Compose, así que
toma la IP del cliente de `X-Forwarded-For` (que nginx reenvía) y los límites de
peticiones son por visitante. Esa cabecera la puede escribir el propio cliente, por lo
que el límite es un freno, no una defensa contra alguien decidido.

### Exponerlo a internet con un túnel (demo)

Para enseñar la app sin servidor ni dominio, un túnel rápido de Cloudflare publica el
stack de producción local en una URL `https://*.trycloudflare.com` con HTTPS. Es para
demos: la URL vive mientras corran esta máquina, Docker y `cloudflared`, y cambia en
cada arranque.

```bash
brew install cloudflared
# Secretos propios en infra/.env.public (ignorado por git), con HTTP_PORT=8088
P() { docker compose -p stocklisto-public -f infra/docker-compose.prod.yml --env-file infra/.env.public "$@"; }
P up -d --build
cloudflared tunnel --no-autoupdate --url http://localhost:8088   # imprime la URL pública
```

El proyecto `stocklisto-public` tiene sus propios volúmenes y no toca los datos locales.
Para arrancar con una copia de los datos locales, levanta solo `db` y restaura un volcado
antes del resto:

```bash
P up -d db
docker exec stocklisto-db-1 sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc --no-owner --no-privileges' \
  | docker exec -i stocklisto-public-db-1 sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner --no-privileges'
P up -d
```

**Cambia las contraseñas antes de compartir la URL.** Las cuentas copiadas traen las de
desarrollo (`Admin1234!`, `Test1234!`). Un ADMIN las restablece en Usuarios →
"Restablecer contraseña" (`PATCH /api/v1/users/{id}` con `{"password": "..."}`; mínimo
10 caracteres), lo que además cierra todas las sesiones de esa cuenta.

Para apagarlo: `Ctrl+C` (o matar el proceso) en `cloudflared` y `P down`. `P down -v`
borra también la base pública.

El stack fue probado de extremo a extremo: fallback de la SPA, API vía nginx,
gzip, assets con caché `immutable` y migraciones desde una base vacía.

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
| `JWT_SECRET` | placeholder | **Obligatoria en prod**. Generar con `openssl rand -hex 32`. |
| `JWT_ACCESS_TTL_MIN` | `30` | Vida del access token |
| `JWT_REFRESH_TTL_DAYS` | `7` | Vida del refresh token |
| `CORS_ORIGINS` | `http://localhost:5173,http://localhost:8000` | Separadas por coma |
| `STOCK_LOCK_TTL_SEC` | `900` | TTL del carrito y sus reservas; se renueva al escribir. |
| `REQUEST_EXPIRY_DAYS` | `7` | Vencimiento automático de solicitudes pendientes. |
| `RATE_LIMIT_ENABLED` | `true` | `false` desactiva los límites en la API; útil para pruebas locales. |
| `API_DOCS_ENABLED` | `true` (backend) | `false` quita Swagger, ReDoc y `openapi.json`. El compose de producción la fija en `false`. |
| `BOOTSTRAP_ADMIN_PASSWORD` | `Admin1234!` | **Obligatoria en prod**. Solo se lee en `0002_seed_admin`. |
| `CURRENCY_SYMBOL` | `Q` | El backend la declara pero no la lee. El frontend usa `VITE_CURRENCY_SYMBOL` (default `Q`), que ningún compose ni `.env.example` establece. |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | vacío | Solo activa `FastAPIInstrumentor.instrument_app`; no hay exporter ni `TracerProvider` configurados, así que establecerla actualmente no tiene efecto visible. |
| `DEBUG` | `false` (backend) | Ambos compose la fuerzan: `true` en local, `false` en prod; `.env` no la cambia en Docker. En ejecución nativa activa el SQL echo de SQLAlchemy (y el logging de depuración). |
| `VITE_API_PROXY_TARGET` / `VITE_USE_POLLING` | `http://localhost:8000` / desactivado | El compose local las fija a `http://api:8000` / `1` para el proxy y el polling de Vite. |
| `WEB_PORT` / `API_PORT` / `POSTGRES_PORT` / `REDIS_PORT` | `5173` / `8000` / `5432` / `6379` | Solo local |
| `HTTP_PORT` / `API_WORKERS` / `CELERY_CONCURRENCY` | `80` / `2` / `4` | Solo prod |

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

`dcl exec api pytest` usa código y pruebas montados, y una BD aislada
`stocklisto_test`: el compose local fija `TEST_DATABASE_URL`; pytest la crea si falta
y aplica las migraciones automáticamente. Sin esa variable, usa `DATABASE_URL`
si ya termina en `_test`, o añade ese sufijo. No usa la BD de desarrollo.
Las pruebas revierten sus transacciones; las de concurrencia usan conexiones y
commits reales y limpian sus filas al terminar.

`pyproject.toml` está horneado, tanto dependencias como configuración de herramientas:
tras cambiarlo, ejecuta `dcl up -d --build`. Reconstruye los cuatro servicios del
backend; reconstruir solo `api` deja `worker`, `beat` y `migrate` con la imagen anterior.

Calidad del frontend, en el host con **Node.js 20+**, desde `frontend/`:

```bash
cd frontend
npm ci
npm run typecheck
npm run lint
npm test
npm run build
```

ESLint exige cero errores y un máximo de **24 warnings** (`--max-warnings 24`).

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
    services/         auth_service, ingress_service, dispatch_service, adjustment_service
    repositories/     Consultas SQLAlchemy async (Repository Pattern)
    models/           ORM: Producto, Lote, MovimientoKardex, AlertaSistema, ...
    schemas/          DTOs Pydantic (CamelModel → camelCase en el cable)
    db/               Session factory async + AsyncUnitOfWork
    core/             config, JWT + argon2, RFC 7807, structlog
    tasks/            Celery: low_stock, expiring_lots, cart_audit, request_expiry
    main.py           App factory, middleware, exception handlers
  tests/              pytest: conftest.py + api/ + services/
  alembic/            Migraciones versionadas
  Dockerfile          Multi-stage: target `dev` y target `runtime`

frontend/
  src/
    pages/            Login, Dashboard, Inventario, Ingreso, Despacho, Kardex,
                      Alertas, Reportes, Usuarios, Configuracion, MisSolicitudes,
                      Despachos, DespachoDetalle (imprimible)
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
  (`cart:{id}:meta`, `cart:{id}:items`, `cart:{id}:reservas`) con TTL
  `STOCK_LOCK_TTL_SEC`. Las reservas por lote (`reserva:lote:{id}`) son atómicas y
  descuentan la disponibilidad para otros carritos. Solo el dueño o ADMIN opera el
  carrito. No hay tabla; las escrituras de stock bloquean filas en PostgreSQL.

---

## Modelo de datos

| Entidad | Notas |
|---|---|
| **Producto** | `codigo` único, `stock_actual` y `costo_promedio_ponderado` materializados por los servicios dentro de la UoW. `id_categoria` obligatoria. |
| **Lote** | Una fila por ingreso. `cantidad_inicial`, `cantidad_actual`, `unidades_por_caja`, `costo_total`, `costo_unitario`, `fecha_vencimiento`, `numero_factura`. `CHECK (0 <= cantidad_actual <= cantidad_inicial)`. |
| **MovimientoKardex** | Append-only. `tipo` ∈ `INGRESO`, `DESPACHO`, `AJUSTE`, `DEVOLUCION`. `cantidad` con signo, `saldo_post_movimiento`, `id_usuario`, `id_usuario_autoriza`, `referencia`, `id_lote`, `id_despacho`. |
| **AlertaSistema** | Alertas de sistema (`STOCK_MINIMO`, `VENCIMIENTO`, generadas por Celery, y `AUTOAPROBACION`) y entradas de autorización (`INGRESO_PENDIENTE`, `DESPACHO_PENDIENTE`, `AJUSTE_PENDIENTE`) enlazadas por `id_solicitud`; su estado y resolución se sincronizan con la solicitud en la misma transacción. Estados de solicitud: `PENDIENTE`, `DEVUELTA`, `APROBADA`, `RECHAZADA`, `CANCELADA`, `VENCIDA`; de sistema: `PENDIENTE`, `RESUELTA`. `payload_json` es legado de solo lectura para la migración `0010`. |
| **Solicitud** | `solicitudes`: autorización numerada (`SOL-n`), tipo `INGRESO`, `DESPACHO`, `AJUSTE` o `DEVOLUCION`, estado, solicitante, resolutor, fecha y motivo de resolución, cabecera, totales, enlaces al despacho y la alerta, y `version_actual`. `autoaprobada` (`0011`) indica que un ADMIN aprobó su propia solicitud. |
| **SolicitudVersion** | `solicitud_versiones`: número de versión, usuario y comentario; conserva el historial de correcciones. |
| **SolicitudLinea** | `solicitud_lineas`: producto, lote, cantidad base con signo, presentación, empaque, costos, vencimiento, motivo y línea de despacho. |
| **Despacho** | Nota numerada con destino, observaciones, unidades, costo, solicitante y autorizador. Estado `EJECUTADO`, `PENDIENTE` o `RECHAZADO`; enlaza la solicitud y los movimientos. |
| **DespachoLinea** | Producto, lote, cantidad en unidades, presentación, costo unitario y `cantidad_devuelta` (`0 <= cantidad_devuelta <= cantidad`). |
| **ConfiguracionSistema** | Fila única (`id = 1`); gobierna alertas y autorizaciones. La política se cachea en Redis y se invalida al guardar configuración. |

El dominio está en español (`producto`, `lote`, `despacho`, `cantidad`) y se mantiene
así. El cable es camelCase; Python es snake_case.

---

## Flujos de negocio

### Ingreso — `POST /api/v1/stock-ingress`

Entra `(cantidadCajas, unidadesPorCaja)` más **exactamente uno** de `costoTotal` o
`costoUnitario`; el servicio deriva el otro. El stock se guarda en unidades base.
ADMIN ejecuta; OPERATOR encola si Configuración → Autorizaciones exige autorización
de ingreso. Ejecutar crea el lote, añade `INGRESO` al Kardex, recalcula el costo
promedio ponderado y sube el stock. Encolar crea `INGRESO_PENDIENTE` sin tocar stock.

El asistente permite una factura multilínea, añadir/editar/quitar líneas y crear un
producto en línea. `POST /api/v1/stock-ingress/batch` recibe cabecera (proveedor,
factura, fecha opcional) y de 1 a 100 líneas: ejecuta todo en una transacción o crea
una sola solicitud por factura. Una línea inválida revierte todo.

### Despacho — carrito en Redis

1. `POST /api/v1/dispatch-carts` crea el carrito. Añadir ítems reserva stock por lote
   de forma atómica; disponibilidad = stock del lote menos reservas vigentes.
2. El reparto por defecto es **FEFO**: lotes activos y no vencidos, primero por
   vencimiento y luego por ingreso. Las cajas se convierten con las unidades por
   caja de cada lote. También se pueden elegir lotes manualmente; la UI avisa si
   se omite uno que vence antes. Solo ADMIN puede permitir lotes vencidos.
3. `POST /api/v1/dispatch-carts/{id}/checkout` recibe destino y observaciones
   opcionales. Ejecuta o encola según configuración y umbrales. Ejecutar bloquea
   lotes y productos, descuenta stock, añade `DESPACHO` por lote al Kardex y libera
   reservas. Encolar crea `DESPACHO_PENDIENTE`, elimina el carrito y deja el stock intacto.

Ambos caminos crean una nota numerada: `EJECUTADO` o `PENDIENTE`. En `/despachos`
ADMIN ve todas y OPERATOR las propias; `/despachos/:id` muestra la nota imprimible.
La aprobación ejecuta la nota; rechazo, cancelación o vencimiento la dejan `RECHAZADO`.

### Autorización — `POST /api/v1/alerts/{id}/approve|reject`

Solo ADMIN aprueba o rechaza. La resolución y el movimiento de stock son una sola
transacción: una solicitud se ejecuta una única vez, incluso con aprobaciones
simultáneas. Se registra quién autorizó, cuándo y el motivo de resolución.
La aprobación siempre ejecuta la última versión (`version_actual`). Un ADMIN puede
aprobar su propia solicitud: siempre queda marcada **«Autoaprobada»** y genera,
en la misma transacción, una alerta `AUTOAPROBACION` en la aplicación para todos
los administradores.

El ciclo incluye `PENDIENTE → DEVUELTA → PENDIENTE (nueva versión) → APROBADA/RECHAZADA/CANCELADA/VENCIDA`.
ADMIN puede **«Devolver para corrección»** (`POST /api/v1/alerts/{id}/return`),
con comentario obligatorio. Solo el solicitante puede corregir una solicitud
`DEVUELTA` (`POST /api/v1/solicitudes/{id}/versiones`): crea una nueva versión y
la devuelve a `PENDIENTE`. Este flujo reemplaza la aprobación parcial y la edición
por el administrador.

El detalle (`GET /api/v1/alerts/{id}/detail`, ADMIN o solicitante) muestra líneas,
totales y previsualización. Al aprobar un despacho se revalidan productos y lotes;
si los lotes originales ya no cubren la cantidad, se reasignan por FEFO. La UI
muestra los cambios; si falta stock real, la operación falla sin cambios parciales.
La UI exige **motivo de rechazo** (la API aún lo admite como opcional).

El solicitante sigue sus operaciones en `/mis-solicitudes` y puede cancelar una
pendiente (`POST /api/v1/alerts/{id}/cancel` → `CANCELADA`). Las solicitudes de más
de `REQUEST_EXPIRY_DAYS` (7 por defecto) vencen automáticamente como `VENCIDA`.
El vencimiento también se aplica a las solicitudes `DEVUELTA`.
Las resueltas se archivan y dejan de contar como no leídas.

### Ajustes, bajas y devoluciones — `/ajustes`, `/devoluciones`

Son endpoints bajo `/api/v1`, operados desde el panel de lotes y la nota de despacho.
Las correcciones añaden movimientos al Kardex; nunca editan movimientos anteriores.

- **Ajuste** (`POST /api/v1/ajustes`): cantidad con signo sobre un lote, dentro de
  `0..cantidad_inicial`, con motivo obligatorio (`CONTEO`, `DANO`, `PERDIDA`,
  `VENCIMIENTO`, `OTRO`). «Dar de baja» un lote vencido lo lleva a cero con motivo
  `VENCIMIENTO`.
- **Devolución** (`POST /api/v1/devoluciones`): devuelve unidades de una línea de
  despacho ejecutado al lote original, a su costo, sin superar la cantidad aún
  retornable. Registra `DEVOLUCION` y acumula `cantidad_devuelta`.
- ADMIN ejecuta; OPERATOR siempre genera `AJUSTE_PENDIENTE`, con el mismo ciclo de
  detalle, aprobación, rechazo, cancelación y vencimiento. VIEWER no puede operar.

### Alertas — Celery Beat

| Tarea | Frecuencia | Qué hace |
|---|---|---|
| `low_stock.evaluate_low_stock` | 300 s | Si `alertasStockActivas`: `STOCK_MINIMO` cuando `stock_minimo > 0` y `stock_actual <= stock_minimo`; `CRITICAL` a ≤50 % del mínimo. Resuelve las que ya no aplican. |
| `expiring_lots.evaluate_expiring_lots` | Diaria 06:00 UTC | Si `alertasVencimientoActivas`: una alerta por lote dentro de `diasAnticipacionVencimiento`; `CRITICAL` a ≤ `max(1, ventana // 4)` días o ya vencido. |
| `cart_audit.audit_expired_carts` | 60 s | Elimina reservas cuyos carritos expiraron. |
| `request_expiry` | Diaria 06:30 UTC | Marca como `VENCIDA` las solicitudes pendientes que superan el plazo. |

Se deduplican por día: stock mínimo por producto, vencimiento por lote. Una alerta
leída o resuelta **se reabre si empeora la severidad**; no si sigue igual. Las de
días anteriores se resuelven al emitir la actual. Los lotes vencidos activos con
stock también alertan. `POST /api/v1/alerts/evaluate` ejecuta ambas evaluaciones
al momento. Las tareas liberan conexiones entre ejecuciones; el fallo por mezclar
event loops está corregido.

### Dashboards, reportes y Kardex

Todos acceden a `/`: ADMIN ve el dashboard completo; OPERATOR ve stock,
vencimientos, movimientos del día, solicitudes propias y acciones rápidas; VIEWER,
solo stock y vencimientos. Los reportes de ADMIN exportan todas las filas en
**CSV o XLSX** desde el backend. El Kardex es paginado («Cargar más», cursor),
con saldo acumulado correcto entre páginas y columna **«Autorizó»**. Cualquier rol que
ve el Kardex lo exporta desde **Exportar**: CSV o Excel
(`GET /api/v1/kardex/products/{id}/export?format=csv|xlsx`, con «Lote» legible y «Lote ID»
al final) o **Imprimir / PDF** (`/kardex/:id/imprimir`, reporte en A4 horizontal con
colores de marca; se guarda como PDF desde el diálogo de impresión).

**Zona horaria.** Configuración → Zona horaria (por defecto `America/Guatemala`) define
el «hoy» del negocio: filtros por fecha, agrupación por día del dashboard, vencimientos,
alertas, exportaciones y las fechas que muestra la interfaz.

Ninguna lista se corta en silencio: reportes, historial de ingresos, alertas,
catálogo de despacho y usuarios continúan con «Cargar más» o páginas y muestran el
total real («50 de 735»). «Valor total inventario» suma **todo** el inventario, no
solo la página visible. Los selectores de producto y usuario buscan en el servidor.

### En el celular

En pantallas pequeñas cada tabla se muestra como tarjetas con lo esencial a la vista
(por ejemplo, stock, estado y acciones en Inventario) y el resto bajo «Ver detalles».
Los botones táctiles miden al menos 44 px, los campos usan 16 px (iOS no hace zoom) y
los botones principales —confirmar ingreso, «Confirmar despacho», registrar ajuste—
quedan fijos abajo aunque el teclado esté abierto. En tabletas la barra lateral pasa a
un menú. La app se puede **instalar** desde el navegador («Agregar a pantalla de
inicio»); no funciona sin conexión, a propósito: no se guardan datos autenticados en el
dispositivo.

---

## Roles y permisos

| Ruta | ADMIN | OPERATOR | VIEWER |
|---|---|---|---|
| `/` Dashboard | ✅ Completo | ✅ Según rol | ✅ Stock y vencimientos |
| `/inventario`, `/kardex/:productId?` | ✅ | ✅ | ✅ |
| `/ingreso`, `/despacho`, `/mis-solicitudes`, `/despachos`, `/despachos/:id` | ✅ | ✅ | ❌ |
| `/solicitudes` Reporte de solicitudes con historial de versiones | ✅ Todas; exportación CSV | ✅ Propias | ❌ |
| `/alertas`, `/reportes`, `/usuarios`, `/configuracion` | ✅ | ❌ | ❌ |

- **ADMIN** — todo, incluida la aprobación de solicitudes.
- **OPERATOR** — ingreso y despacho ejecutan o se encolan según Configuración →
  Autorizaciones; ajustes y devoluciones siempre se encolan. Crea y edita productos
  directamente (`POST /products`, `PATCH /products/{id}`); cambiar `activo` es solo ADMIN.
- **Umbrales de despacho** — unidades o monto, inclusivos, aplican a **todos los
  roles**, incluido ADMIN. ADMIN puede aprobar su propia solicitud; siempre queda
  marcada «Autoaprobada» y alerta a todos los administradores.
- **VIEWER** — solo lectura.

`RequireRole` en el frontend lee el store de Zustand persistido: es una guarda de UX,
**no** un límite de seguridad. La autorización real la impone `require_role(...)` en
el backend.

**Auth:** JWT de acceso (`JWT_ACCESS_TTL_MIN`, 30 min) + refresh (7 días, `jti`
guardado hasheado). `get_current_user` relee el usuario de la BD en cada request y
rechaza cuentas desactivadas. Contraseñas con argon2id.

**Rate limiting efectivo:** 300 peticiones/min por IP en `/api/` (salvo health),
y además 10/min en login. Devuelve 429 `rate_limited`; los contadores son por
proceso de uvicorn. `RATE_LIMIT_ENABLED=false` desactiva la aplicación de límites.

---

## Migraciones

Cadena actual: `0001` → `0002` → `0003` (`update_admin_email`) → `0004_auth_alerts` →
`0005_system_config` → `0006_alert_resolution` → `0007_alert_lots` →
`0008_despachos` → `0009_devoluciones` → `0010_solicitudes` → `0011_autoaprobacion`.

⚠️ Revisa a mano cada `alembic revision --autogenerate`: los nombres de índices de
los modelos y las migraciones difieren, así que puede proponer cambios de índices
ajenos a la modificación que intentas hacer.

---

## Estado del proyecto

Estado revisado al **2026-11-15**, tras las últimas integraciones:

- **Producto:** ingreso por factura multilínea con creación de productos en línea;
  despacho con reservas por lote, FEFO o selección manual y nota imprimible;
  autorizaciones con detalle, versiones, devolución para corrección, rechazo motivado,
  autoaprobación señalada y alertada, cancelación, vencimiento y
  reasignación de lotes; ajustes, bajas y devoluciones; alertas configurables por
  lote, dashboards por rol, exportaciones CSV/XLSX y Kardex paginado con autorizador;
  listas completas a cualquier volumen y uso cómodo en celular e instalable.
- **Calidad:** 401 pruebas pytest contra `stocklisto_test` aislada y 156 pruebas
  vitest. Ruff, mypy y ESLint en verde (ESLint admite hasta 22 warnings). Verificado
  también con datos de volumen (5.000 productos, 50.000 movimientos, 2.000 solicitudes;
  `python -m app.devtools.seed_scale`, solo sobre una base `*_scale`).
  Flujos verificados con Playwright y accesibilidad con axe, sin hallazgos graves
  ni críticos. Reservas, configuración y tareas Celery ya funcionan.
- **Solicitudes:** viven en `solicitudes`, `solicitud_versiones` y
  `solicitud_lineas`; la migración `0010` convirtió todas las solicitudes JSON
  heredadas sin pérdida de datos.
- **Decisiones de producto resueltas:** un ADMIN puede aprobar su propia solicitud;
  siempre se marca «Autoaprobada» y genera una alerta en la aplicación para todos
  los administradores. «Devolver para corrección», con comentario obligatorio y
  corrección solo por el solicitante, reemplaza la aprobación parcial y la edición
  por el administrador. `alertasIngresoPendiente` / `alertasDespachoPendiente`
  están ocultos hasta que exista correo; serán los interruptores para notificar
  nuevas solicitudes y no desactivan su creación.
- **Decisiones de producto abiertas:** notificaciones por correo (el propietario
  configurará SMTP; `AUTOAPROBACION` y las alertas de solicitudes son los puntos
  de integración) y CI. GitHub Actions sigue deshabilitado a nivel de repositorio
  hasta que el software esté en uso. Existe `.github/workflows/ci.yml`, pero no
  corre; quedan pendientes habilitar Actions y proteger `main`. Ejecuta los
  controles localmente.

Consulta **`FUTURE.md`** y **`plan.md`** («Not scheduled») para las decisiones
pendientes; sus descripciones históricas de problemas ya resueltos no son fallos
actuales del producto.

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
`backend/app`, `backend/alembic` y `backend/tests` están montados. Los cambios en
`pyproject.toml`, incluso `[tool.*]`, exigen `dcl up -d --build` para reconstruir
`api`, `worker`, `beat` y `migrate`. Tras cambiar tareas, `dcl restart worker beat`.

**Una dependencia nueva del frontend no aparece**
`node_modules` se instala al construir la imagen: `dcl up -d --build web` tras
cambiar `frontend/package.json` o el lockfile.

**429 al probar en local**
Vite hace que todos los navegadores compartan una IP y el mismo límite. Espera un
minuto o ejecuta la API con `RATE_LIMIT_ENABLED=false`. En Docker, añade esa variable
al entorno del servicio `api` y recréalo; ponerla solo en `.env` no la inyecta.

**No aparecen alertas**
Revisa Configuración → Alertas y `dcl logs worker`. Un ADMIN puede forzar la
evaluación con `POST /api/v1/alerts/evaluate`.

**`migrate` falla y nada arranca**
Es el comportamiento esperado. `dcl logs migrate` para ver el error. Tras arreglarlo,
`dcl up -d`.

**El stack de producción no arranca: `… is required`**
Falta o está vacío uno de los cuatro secretos: `POSTGRES_PASSWORD`, `REDIS_PASSWORD`,
`JWT_SECRET`, `BOOTSTRAP_ADMIN_PASSWORD`. Define valores fuertes en `infra/.env`.
Los placeholders de la plantilla no se detectan: sustitúyelos a mano.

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
