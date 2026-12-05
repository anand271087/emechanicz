from datetime import date
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.services.item_descriptions import capitalize_first

VendorProjectStatus = Literal["not_started", "in_progress", "on_hold", "completed", "cancelled"]


class VpPartIn(BaseModel):
    description: str
    part_no: str = ""
    qty: float = Field(gt=0)
    unit: str = "Nos"
    delivered_qty: float = Field(0, ge=0)

    @field_validator("description")
    @classmethod
    def description_required(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("Every part needs a description")
        return capitalize_first(v.strip())


class VendorProjectIn(BaseModel):
    title: str
    vendor_id: str
    description: str = ""
    customer_id: str | None = None
    customer_po_id: str | None = None
    customer_po_no: str = ""
    project_name: str = ""
    given_on: date
    due_on: date | None = None
    completed_on: date | None = None
    status: VendorProjectStatus = "not_started"
    parts: list[VpPartIn] = []

    @field_validator("title")
    @classmethod
    def title_required(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("Give the project a name")
        return v.strip()

    @field_validator("vendor_id")
    @classmethod
    def vendor_required(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("Pick the vendor")
        return v


class VpNoteIn(BaseModel):
    noted_on: date
    text: str

    @field_validator("text")
    @classmethod
    def text_required(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("Write the update")
        return v.strip()
