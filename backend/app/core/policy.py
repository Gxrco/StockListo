"""Cached system policy shared by evaluations and authorization decisions."""

import json
from dataclasses import asdict, dataclass, fields
from decimal import Decimal
from typing import Literal

from app.core.redis import get_redis
from app.db.uow import AsyncUnitOfWork

POLICY_CACHE_KEY = "configuracion_sistema:policy"
POLICY_CACHE_TTL = 60


@dataclass(frozen=True)
class SystemPolicy:
    zona_horaria: str = "America/Guatemala"
    sugerir_codigo: bool = True
    alertas_stock_activas: bool = True
    alertas_vencimiento_activas: bool = True
    alertas_ingreso_pendiente: bool = True
    alertas_despacho_pendiente: bool = True
    dias_anticipacion_vencimiento: int = 30
    requerir_auth_ingreso_operador: bool = True
    requerir_auth_despacho: bool = True
    despacho_auth_umbral_unidades: int = 500
    despacho_auth_umbral_monto: Decimal = Decimal("10000.00")


async def load_policy(uow: AsyncUnitOfWork) -> SystemPolicy:
    redis = get_redis()
    cached = await redis.get(POLICY_CACHE_KEY)
    if cached is not None:
        values = json.loads(cached)
        values["despacho_auth_umbral_monto"] = Decimal(values["despacho_auth_umbral_monto"])
        return SystemPolicy(**values)
    cfg = await uow.config.get()
    policy = (
        SystemPolicy(**{field.name: getattr(cfg, field.name) for field in fields(SystemPolicy)})
        if cfg is not None
        else SystemPolicy()
    )
    await redis.set(POLICY_CACHE_KEY, json.dumps(asdict(policy), default=str), ex=POLICY_CACHE_TTL)
    return policy


async def invalidate_policy() -> None:
    await get_redis().delete(POLICY_CACHE_KEY)


def needs_authorization(
    role: str,
    operation: Literal["INGRESO", "DESPACHO"],
    units: int,
    amount: Decimal,
    policy: SystemPolicy,
) -> bool:
    """Dispatch limits apply to every role, including ADMIN, at the threshold."""
    if operation == "INGRESO":
        return role != "ADMIN" and policy.requerir_auth_ingreso_operador
    return (
        (role != "ADMIN" and policy.requerir_auth_despacho)
        or units >= policy.despacho_auth_umbral_unidades
        or amount >= policy.despacho_auth_umbral_monto
    )
