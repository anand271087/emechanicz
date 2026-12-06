from datetime import date
from typing import Literal

from pydantic import BaseModel, Field, field_validator


class StockItemIn(BaseModel):
    code: str = Field("", max_length=60)
    name: str = Field(max_length=200)
    part_no: str = Field("", max_length=120)
    unit: str = "Nos"
    category: str = ""
    location: str = ""
    min_qty: float = Field(0, ge=0)
    notes: str = ""
    active: bool = True

    @field_validator("name")
    @classmethod
    def name_required(cls, v: str) -> str:
        v = " ".join(v.split())
        if not v:
            raise ValueError("Give the item a name")
        return v

    @field_validator("code", "part_no", "category", "location")
    @classmethod
    def tidy(cls, v: str) -> str:
        return " ".join(v.split())

    @field_validator("unit")
    @classmethod
    def unit_default(cls, v: str) -> str:
        return v.strip() or "Nos"


# Manual movements. "adjust" takes the counted quantity, not a difference.
ManualKind = Literal["opening", "in", "issue", "return", "adjust"]


class StockMoveIn(BaseModel):
    item_id: str
    kind: ManualKind
    qty: float = Field(ge=0, le=100_000_000)  # adjust: what was counted (may be 0); others: more than 0
    on_date: date
    project_id: str | None = None
    person_id: str | None = None
    note: str = ""


class IssueRequestIn(BaseModel):
    """Fill a material request from stock: issue to its project and person, and mark it received."""
    item_id: str
    qty: float = Field(gt=0)
    on_date: date | None = None
