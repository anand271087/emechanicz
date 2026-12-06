from datetime import date

from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.services.item_descriptions import capitalize_first


class VendorIn(BaseModel):
    name: str
    address: str = ""
    gstin: str = ""
    state: str = ""
    contact_person: str = ""
    phone: str = ""
    email: str = ""
    payment_terms: str = ""
    bank_details: str = ""
    notes: str = ""
    specialisation: str = ""
    location: str = ""

    @field_validator("name")
    @classmethod
    def name_required(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("Vendor name is required")
        return v.strip()

    @field_validator("gstin")
    @classmethod
    def gstin_upper(cls, v: str) -> str:
        return v.strip().upper()


class PoItemIn(BaseModel):
    description: str
    part_no: str = ""
    hsn: str = ""
    unit: str = "Nos"
    qty: float = Field(gt=0)
    unit_price: float = Field(ge=0)

    @field_validator("description")
    @classmethod
    def description_required(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("Every line needs a description")
        return capitalize_first(v.strip())


class PurchaseOrderIn(BaseModel):
    po_no: str
    po_date: date
    vendor_id: str
    quote_id: str | None = None
    # Who the purchase is for, so purchases can be totalled per customer, project and customer PO.
    customer_id: str | None = None
    project_name: str = ""
    customer_po_id: str | None = None
    customer_po_no: str = ""
    location: str = "Bangalore"
    reference: str = ""
    delivery_address: str = ""
    delivery_date: date | None = None
    gst_percent: float = Field(18, ge=0, le=100)
    tax_split: Literal["cgst_sgst", "igst"] = "cgst_sgst"
    payment_terms: str = ""
    items: list[PoItemIn] = Field(min_length=1)
    terms: list[str] = []
    notes: str = ""

    @field_validator("po_no")
    @classmethod
    def po_no_required(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("PO number is required")
        return v.strip()

    @field_validator("terms")
    @classmethod
    def drop_blank_terms(cls, v: list[str]) -> list[str]:
        return [t.strip() for t in v if t.strip()]


class ReceiptLineIn(BaseModel):
    item_id: str
    qty: float = Field(gt=0)
    stock_item_id: str | None = None  # add to stock as this item (remembered on the PO line)


class ReceiptIn(BaseModel):
    received_on: date
    dc_no: str = ""             # the vendor's delivery challan no
    dc_date: date | None = None
    note: str = ""
    lines: list[ReceiptLineIn] = Field(min_length=1)


class PaymentIn(BaseModel):
    paid_on: date
    amount: float = Field(gt=0)
    mode: str = ""
    reference: str = ""
    note: str = ""


class PoSeqSettings(BaseModel):
    prefix: str = Field(pattern=r"^[A-Za-z]{1,6}$")
    fy: str = Field(pattern=r"^\d{2}-\d{2}$")
    seq: int = Field(ge=0)


class PoDefaults(BaseModel):
    gst_percent: float = Field(18, ge=0, le=100)
    billing_address: str = ""
    billing_contact: str = ""
    tin_line: str = ""
    location: str = "Bangalore"
    delivery_address: str = ""
    terms: list[str] = []


class PoImportIn(PurchaseOrderIn):
    """An old PO read from a file and checked by a person. Without vendor_id, new_vendor is added to the list."""
    vendor_id: str = ""
    new_vendor: VendorIn | None = None
