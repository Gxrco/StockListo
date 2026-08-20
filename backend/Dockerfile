# syntax=docker/dockerfile:1
#
# Two targets, one dependency layer:
#   target: dev      → app code arrives via bind mount, uvicorn --reload
#   target: runtime  → app code baked in, non-root, no reload
#
# Migrations are NOT run here. infra/docker-compose*.yml runs them once through a
# dedicated `migrate` service so api/worker/beat never race on `alembic upgrade head`.

# ── base ──────────────────────────────────────────────────────────────────────
FROM python:3.12-slim AS base

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
        gcc libpq-dev curl \
    && rm -rf /var/lib/apt/lists/*

# Dependency layer: only invalidated by pyproject.toml, not by app code.
COPY pyproject.toml ./
COPY app ./app
RUN pip install -e .

# ── dev ───────────────────────────────────────────────────────────────────────
FROM base AS dev

RUN pip install -e ".[dev]"
COPY . .

EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--reload"]

# ── runtime ───────────────────────────────────────────────────────────────────
FROM base AS runtime

COPY . .

# Non-root. Celery Beat writes its schedule to /tmp (see the compose command).
RUN adduser --system --group --no-create-home stocklisto \
    && chown -R stocklisto:stocklisto /app
USER stocklisto

EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
