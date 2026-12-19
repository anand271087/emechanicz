from datetime import date
from typing import Literal

from pydantic import BaseModel, Field, field_validator

CustomerPoStatus = Literal["received", "in_progress", "on_hold", "cancelled", "closed"]


class CustomerPoStatusIn(BaseModel):
    status: CustomerPoStatus


class CustomerPoIn(BaseModel):
    customer_id: str
    po_no: str
    po_date: date | None = None
    project_name: str = ""
    description: str = ""
    quote_id: str | None = None
    amount: float | None = Field(None, ge=0)
    quantity: float | None = Field(None, ge=0)
    currency: Literal["INR", "USD"] = "INR"
    status: CustomerPoStatus = "received"
    notes: str = ""

    @field_validator("po_no")
    @classmethod
    def po_no_required(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("Customer PO number is required")
        return v.strip()

    @field_validator("customer_id")
    @classmethod
    def customer_required(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("Pick the customer")
        return v
