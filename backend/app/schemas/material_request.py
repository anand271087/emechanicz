import re
from datetime import date
from typing import Literal

from pydantic import BaseModel, Field, field_validator

MrStatus = Literal["to_procure", "ordered", "received", "cancelled"]


class MrLineIn(BaseModel):
    item: str  # description
    specification: str = ""
    part_no: str = ""  # part no / make
    size: str = ""
    grade: str = ""
    link: str = ""
    qty: float = Field(gt=0, le=10_000_000)
    unit: str = "Nos"

    @field_validator("item")
    @classmethod
    def item_required(cls, v: str) -> str:
        v = " ".join(v.split())
        if not v:
            raise ValueError("Say what is needed")
        return v

    @field_validator("part_no", "size", "grade", "specification")
    @classmethod
    def tidy(cls, v: str) -> str:
        return " ".join(v.split())

    @field_validator("link")
    @classmethod
    def web_link(cls, v: str) -> str:
        v = v.strip()
        if v and not re.match(r"https?://", v, re.I):
            v = "https://" + v  # also keeps javascript: and similar from becoming a clickable link
        return v[:1000]

    @field_validator("unit")
    @classmethod
    def unit_default(cls, v: str) -> str:
        return v.strip() or "Nos"


class _Header(BaseModel):
    summary: str = ""  # what is needed, in one line
    customer_id: str | None = None
    project_id: str | None = None
    project_name: str = ""  # typed when the job isn't a tracked project

    @field_validator("summary", "project_name")
    @classmethod
    def one_line(cls, v: str) -> str:
        return " ".join(v.split())[:300]


class MrIn(_Header):
    """One request: what is needed in one line, customer and project (optional), when it's needed, and lines."""
    needed_by: date | None = None
    urgent: bool = False
    notes: str = ""
    lines: list[MrLineIn] = Field(min_length=1, max_length=50)


class MrUpdateIn(MrLineIn, _Header):
    needed_by: date | None = None
    urgent: bool = False
    notes: str = ""


class MrStatusIn(BaseModel):
    status: MrStatus
    note: str = ""
    po_id: str | None = None
