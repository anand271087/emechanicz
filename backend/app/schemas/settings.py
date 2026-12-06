from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.delivery_challan import DcDefaults, DcSeqSettings
from app.schemas.leave import LeaveSettings
from app.schemas.project import ProjectStagesSetting
from app.schemas.purchase_order import PoDefaults, PoSeqSettings
from app.schemas.quote import DetailedFields


class CompanySettings(BaseModel):
    name: str
    signatory_name: str = ""
    footer_address: str = ""
    phone: str = ""
    emails: str = ""
    gst_no: str = ""
    closing_line: str = ""
    system_generated_note: str = ""


class QuoteSeqSettings(BaseModel):
    prefix: str = Field(pattern=r"^[A-Za-z]{0,6}$")
    fy: str = Field(pattern=r"^\d{2}-\d{2}$")
    seq: int = Field(ge=0)


class DetailedDefaults(DetailedFields):
    cover_address: str = ""
    terms: list[str] = []


SETTING_MODELS = {
    "detailed_defaults": DetailedDefaults,
    "company": CompanySettings,
    "quote_seq": QuoteSeqSettings,
    "default_terms": list[str],
    "default_intro": str,
    "po_seq": PoSeqSettings,
    "po_defaults": PoDefaults,
    "dc_seq": DcSeqSettings,
    "dc_defaults": DcDefaults,
    "leave_settings": LeaveSettings,
    "project_stages": ProjectStagesSetting,
}


class SettingIn(BaseModel):
    value: object


class UserIn(BaseModel):
    email: str = Field(pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    password: str = Field(min_length=8)
    role: Literal["admin", "user"] = "user"
    name: str = Field("", max_length=80)


class UserModulesIn(BaseModel):
    modules: list[str]
    can_assign_tasks: bool | None = None  # None: leave as it is


class UserNameIn(BaseModel):
    name: str = Field(max_length=80)
