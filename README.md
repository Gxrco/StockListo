# StockListo

Gestión de inventario por lotes con entradas, despachos, Kardex y autorizaciones por rol.

## Desarrollo local

Instala Docker y Docker Compose v2. Ejecuta estos comandos desde la raíz del proyecto.

```bash
cp -n infra/.env.example infra/.env
docker compose -f infra/docker-compose.yml --env-file infra/.env up -d --build
```

El arranque aplica las migraciones. Abre [StockListo](http://localhost:5173) e inicia sesión con
`admin@stocklisto.dev` y la contraseña de `BOOTSTRAP_ADMIN_PASSWORD` usada al crear la base.

[Documentación de la API](http://localhost:8000/api/docs) · [Estado del servicio](http://localhost:8000/health)

## Pruebas

Ejecuta las pruebas con los contenedores en marcha.

```bash
docker compose -f infra/docker-compose.yml exec api pytest
docker compose -f infra/docker-compose.yml exec web npm test
```

[GitHub Actions](https://github.com/Gxrco/StockListo/actions/workflows/ci.yml) valida el backend
con Python 3.12, PostgreSQL 16 y Redis 7, y el frontend con Node.js 24. Se ejecuta en cada
push y pull request a `main`, y también se puede iniciar manualmente.

## Producción

Tras pasar el CI en `main`, abre la ejecución en [Actions](https://github.com/Gxrco/StockListo/actions/workflows/ci.yml),
revisa el commit y selecciona **Review deployments → production → Approve and deploy**.
El VPS solo acepta la última revisión de `main`. Prepara las imágenes, respalda PostgreSQL,
aplica las migraciones y comprueba la salud del servicio. Los pull requests solo ejecutan CI.
