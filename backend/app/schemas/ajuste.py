from __future__ import annotations

import uuid
from typing import Literal

from pydantic import Field, field_validator

from app.schemas.common import CamelModel


class AjusteCreate(CamelModel):
    lote_id: uuid.UUID
    cantidad: int = Field(strict=True)
    motivo: Literal["CONTEO", "DANO", "PERDIDA", "VENCIMIENTO", "OTRO"]
    detalle: str | None = Field(default=None, max_length=400)

    @field_validator("cantidad")
    @classmethod
    def nonzero(cls, value: int) -> int:
        if value == 0:
            raise ValueError("La cantidad debe ser distinta de cero.")
        return value


class DevolucionCreate(CamelModel):
    despacho_id: uuid.UUID
    linea_id: uuid.UUID
    cantidad: int = Field(gt=0, strict=True)
    motivo: str | None = Field(default=None, max_length=400)
