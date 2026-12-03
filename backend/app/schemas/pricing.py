"""Internal cost sheet behind a quotation: parts list (material cost), extras and margin → selling price."""
from typing import Literal

from pydantic import BaseModel, Field, field_validator

DEFAULT_EXTRAS = ("Labour / assembly", "Design", "Overheads & transport")


class PricingHeader(BaseModel):
    project_name: str = ""
    fixture_type: str = ""
    module_no: str = ""
    prepared_by: str = ""
    checked_by: str = ""
    issued_by: str = ""
    contact: str = ""
    project_owner: str = ""
    qty: float = Field(1, ge=0)  # number of fixtures; the sheet's costs are for one


class PricingRow(BaseModel):
    """A section heading (only `particulars` used) or a part line."""
    kind: Literal["section", "part"] = "part"
    particulars: str = ""
    material: str = ""
    part_no: str = ""
    vendor: str = ""
    qty: float | None = Field(None, ge=0)
    unit_price: float | None = Field(None, ge=0)
    received: str = ""
    comments: str = ""

    @property
    def blank(self) -> bool:
        return not any([self.particulars.strip(), self.material.strip(), self.part_no.strip(),
                        self.vendor.strip(), self.received.strip(), self.comments.strip(),
                        self.qty is not None, self.unit_price is not None])


class PricingExtra(BaseModel):
    label: str = ""
    amount: float | None = Field(None, ge=0)


class PricingSheet(BaseModel):
    header: PricingHeader = PricingHeader()
    rows: list[PricingRow] = Field([], max_length=2000)
    extras: list[PricingExtra] = Field(default_factory=lambda: [PricingExtra(label=x) for x in DEFAULT_EXTRAS])
    margin_percent: float = Field(0, ge=0, le=1000)
    usd_rate: float | None = Field(None, gt=0)  # rupees per US dollar, for USD quotations
    target_sl_no: int | None = None  # quotation line that receives the selling price


class PricingSaveIn(PricingSheet):
    apply_price: bool = False  # also set the target line's unit price


class TemplateIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    sheet: PricingSheet
    replace: bool = False  # overwrite a template with the same name

    @field_validator("name")
    @classmethod
    def strip_name(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("Template name is required")
        return " ".join(v.split())
