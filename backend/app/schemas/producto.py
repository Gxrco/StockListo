from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Literal

from pydantic import Field, field_validator, model_validator

from app.schemas.common import CamelModel


class ProductoCreate(CamelModel):
    codigo: str = Field(min_length=1, max_length=60)
    nombre: str = Field(min_length=1, max_length=200)
    descripcion: str | None = None
    unidad_base: str = "unidad"
    stock_minimo: int = Field(default=0, ge=0)
    id_categoria: uuid.UUID

    @field_validator("codigo", mode="before")
    @classmethod
    def strip_codigo(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class ProductoUpdate(CamelModel):
    activo: bool | None = None
    nombre: str | None = None
    descripcion: str | None = None
    unidad_base: str | None = None
    stock_minimo: int | None = None
    id_categoria: uuid.UUID | None = None


class CategoriaRead(CamelModel):
    id: uuid.UUID
    nombre: str

    model_config = {"from_attributes": True, **CamelModel.model_config}


class ProductoRead(CamelModel):
    id: uuid.UUID
    codigo: str
    nombre: str
    descripcion: str | None
    unidad_base: str
    stock_minimo: int
    stock_actual: int
    costo_promedio_ponderado: Decimal
    activo: bool
    id_categoria: uuid.UUID
    categoria: CategoriaRead | None = None

    model_config = {"from_attributes": True, **CamelModel.model_config}


class LoteUpdate(CamelModel):
    model_config = {**CamelModel.model_config, "extra": "forbid"}

    fecha_vencimiento: date | None = None
    numero_factura: str | None = Field(default=None, max_length=60)
    descripcion: str | None = Field(default=None, max_length=255)
    activo: bool | None = None

    @model_validator(mode="after")
    def reject_null_active(self) -> LoteUpdate:
        if "activo" in self.model_fields_set and self.activo is None:
            raise ValueError("activo no puede ser nulo")
        return self


class LoteRead(CamelModel):
    id: uuid.UUID
    cantidad_actual: int
    cantidad_inicial: int
    unidades_por_caja: int
    costo_unitario: Decimal
    fecha_vencimiento: date | None
    fecha_ingreso: datetime
    numero_factura: str | None
    descripcion: str | None
    activo: bool
    proveedor_nombre: str | None
    estado_lote: Literal["ACTIVO", "AGOTADO", "VENCIDO", "INACTIVO"]
