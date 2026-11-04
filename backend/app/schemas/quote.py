from datetime import date
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from app.services.item_descriptions import capitalize_first


class QuoteItemIn(BaseModel):
    sl_no: int
    description: str
    qty: float | None = Field(None, ge=0)
    unit_price: float | None = Field(None, ge=0)
    group_id: int | None = None
    ets_part_no: str = ""
    material_part_no: str = ""
    category: str = ""

    @field_validator("description")
    @classmethod
    def first_letter_capital(cls, v: str) -> str:
        return capitalize_first(v)

    @model_validator(mode="after")
    def qty_and_price_together(self):
        if (self.qty is None) != (self.unit_price is None):
            raise ValueError(f"Row {self.sl_no}: enter both qty and price, or neither")
        return self

    @property
    def priced(self) -> bool:
        return self.qty is not None


class BomRowIn(BaseModel):
    """One Bill of Materials line; every field is optional."""
    sl_no: int = 0
    ets_part_no: str = ""
    description: str = ""
    material_part_no: str = ""
    qty: float | None = Field(None, ge=0)
    unit_price: float | None = Field(None, ge=0)
    category: str = ""

    @property
    def blank(self) -> bool:
        return not any([self.ets_part_no.strip(), self.description.strip(), self.material_part_no.strip(),
                        self.category.strip(), self.qty is not None, self.unit_price is not None])


class Contact(BaseModel):
    name: str = ""
    mobile: str = ""
    email: str = ""


class DetailedFields(BaseModel):
    """Sections only the Detailed (proposal) format prints. Text may use {customer}, {project}, {currency}."""
    project_title: str = ""
    introduction: str = ""
    overview: str = ""
    deliverables: list[str] = []
    order_address: str = ""
    sales_contact: Contact = Contact()
    technical_contact: Contact = Contact()
    bank_details: list[str] = []
    terms_after: list[str] = []
    closing: str = ""


QuoteFormat = Literal["standard", "detailed"]
Currency = Literal["INR", "USD"]


class QuoteIn(BaseModel):
    ref_no: str
    customer_id: str
    kind_attn: str = ""
    quote_date: date
    issue_status: str = "1.1"
    intro: str = ""
    terms: list[str] = []
    items: list[QuoteItemIn] = []
    format: QuoteFormat = "standard"
    currency: Currency = "INR"
    details: DetailedFields = DetailedFields()
    bom: list[BomRowIn] = []
    show_bom: bool = False

    @field_validator("ref_no")
    @classmethod
    def ref_required(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("Ref no is required")
        return v.strip()

    @model_validator(mode="after")
    def groups_valid(self):
        seen_closed: set[int] = set()
        prev = None
        for it in self.items:
            g = it.group_id
            if g is not None and g != prev and g in seen_closed:
                raise ValueError(f"Merged-price rows (group {g}) must be consecutive")
            if prev is not None and g != prev:
                seen_closed.add(prev)
            prev = g
        for g in {i.group_id for i in self.items if i.group_id is not None}:
            if sum(1 for i in self.items if i.group_id == g and i.priced) > 1:
                raise ValueError(f"Merged-price group {g} can have only one priced row")
        return self
