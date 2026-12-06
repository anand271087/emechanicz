from datetime import date
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.services.item_descriptions import capitalize_first


class DcItemIn(BaseModel):
    description: str
    part_no: str = ""
    qty: float = Field(gt=0)
    unit: str = "Nos"
    remarks: str = ""
    stock_item_id: str | None = None  # outward: taken out of stock as this item

    @field_validator("description")
    @classmethod
    def description_required(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("Every line needs a description")
        return capitalize_first(v.strip())


class DeliveryChallanIn(BaseModel):
    direction: Literal["outward", "inward"]
    dc_no: str
    dc_date: date
    dc_type: Literal["returnable", "non_returnable"] = "non_returnable"
    party_type: Literal["customer", "vendor", "other"] = "customer"
    customer_id: str | None = None
    vendor_id: str | None = None
    party_name: str
    party_address: str = ""
    kind_attn: str = ""
    party_phone: str = ""
    party_gstin: str = ""
    po_no: str = ""
    party_dc_no: str = ""
    party_dc_date: date | None = None
    reference: str = ""
    vehicle_no: str = ""
    expected_return_date: date | None = None
    remarks: str = ""
    notes: str = ""
    items: list[DcItemIn] = Field(min_length=1)

    @field_validator("dc_no", "party_name")
    @classmethod
    def required(cls, v: str, info) -> str:
        if not v.strip():
            raise ValueError("DC number is required" if info.field_name == "dc_no" else "Enter who the challan is for")
        return v.strip()


class DcFileEdit(BaseModel):
    caption: str = Field("", max_length=300)


class DcSeqSettings(BaseModel):
    fy: str = Field(pattern=r"^\d{2}-\d{2}$")
    outward: int = Field(ge=0)
    inward: int = Field(ge=0)


class DcDefaults(BaseModel):
    header_lines: list[str] = []
    vat_line: str = ""
    outward_remarks: str = ""
    inward_remarks: str = ""
