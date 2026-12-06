from datetime import date
from typing import Literal

from pydantic import BaseModel, Field, field_validator

MrStatus = Literal["to_procure", "ordered", "received", "cancelled"]


class MrLineIn(BaseModel):
    item: str
    specification: str = ""
    qty: float = Field(gt=0, le=10_000_000)
    unit: str = "Nos"

    @field_validator("item")
    @classmethod
    def item_required(cls, v: str) -> str:
        v = " ".join(v.split())
        if not v:
            raise ValueError("Say what is needed")
        return v

    @field_validator("unit")
    @classmethod
    def unit_default(cls, v: str) -> str:
        return v.strip() or "Nos"


class MrIn(BaseModel):
    """One request: a project (optional), when it's needed and one or more lines."""
    project_id: str | None = None
    needed_by: date | None = None
    urgent: bool = False
    notes: str = ""
    lines: list[MrLineIn] = Field(min_length=1, max_length=50)


class MrUpdateIn(MrLineIn):
    project_id: str | None = None
    needed_by: date | None = None
    urgent: bool = False
    notes: str = ""


class MrStatusIn(BaseModel):
    status: MrStatus
    note: str = ""
    po_id: str | None = None
