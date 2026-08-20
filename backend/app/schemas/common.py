"""Shared response envelope and pagination models."""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict


def to_camel(s: str) -> str:
    parts = s.split("_")
    return parts[0] + "".join(p.capitalize() for p in parts[1:])


class CamelModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class DataResponse[T](BaseModel):
    data: T


class PaginatedMeta(BaseModel):
    total: int
    page: int
    perPage: int
    pages: int


class PaginatedResponse[T](BaseModel):
    data: list[T]
    meta: PaginatedMeta
