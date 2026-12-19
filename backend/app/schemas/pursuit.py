from datetime import date
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.schemas.customer import clean_region

PursuitSource = Literal["email", "phone", "visit", "tender", "referral", "repeat", "other"]
StepAction = Literal["done", "skip", "reopen"]
EnquiryType = Literal["", "functional_fixture", "toggle_fixture", "ict_fixture", "program_development",
                      "ate_with_program", "custom_rack", "buy_and_sell", "rack_build", "rework", "other"]


def _required(v: str, msg: str) -> str:
    if not v.strip():
        raise ValueError(msg)
    return v.strip()


class PursuitIn(BaseModel):
    title: str
    customer_id: str | None = None
    prospect_name: str = ""
    contact_name: str = ""
    contact_phone: str = ""
    contact_email: str = ""
    address: str = ""
    region: str = ""
    source: PursuitSource = "email"
    enquiry_type: EnquiryType = ""
    received_on: date
    quote_due_on: date | None = None
    owner_name: str = ""
    est_value: float | None = Field(None, ge=0)
    currency: Literal["INR", "USD"] = "INR"
    description: str = ""
    # Set from the form: open (quotation to be given), lost or dropped (not pursued); None keeps it as it is.
    status: Literal["open", "lost", "dropped"] | None = None
    outcome_note: str = ""

    @field_validator("region")
    @classmethod
    def known_region(cls, v: str) -> str:
        return clean_region(v)

    @field_validator("title")
    @classmethod
    def title_required(cls, v: str) -> str:
        return _required(v, "Say in a few words what the customer wants")


class RequirementIn(BaseModel):
    q: str
    a: str = ""


class RequirementsIn(BaseModel):
    items: list[RequirementIn]
    done: bool = False


class StepIn(BaseModel):
    action: StepAction
    note: str = ""
    go: bool | None = None  # the go / no-go decision: False drops the enquiry (needs a note)


class QuoteLinkIn(BaseModel):
    quote_id: str | None = None


class OutcomeIn(BaseModel):
    result: Literal["won", "lost"]
    note: str = ""
    po_no: str = ""
    po_date: date | None = None
    amount: float | None = Field(None, ge=0)


class PursuitNoteIn(BaseModel):
    noted_on: date
    text: str
    next_on: date | None = None

    @field_validator("text")
    @classmethod
    def text_required(cls, v: str) -> str:
        return _required(v, "Write what happened")


class StatusIn(BaseModel):
    """The list's Status dropdown: open (quotation to be given), lost or dropped (not pursued)."""
    status: Literal["open", "lost", "dropped"]
    outcome_note: str = ""


class HandlersIn(BaseModel):
    names: list[str]

    @field_validator("names")
    @classmethod
    def clean(cls, v: list[str]) -> list[str]:
        out: list[str] = []
        for n in (" ".join(x.split()) for x in v):
            if n and n.lower() not in (o.lower() for o in out):
                out.append(n[:80])
        return out


class ChecklistIn(BaseModel):
    questions: list[str]

    @field_validator("questions")
    @classmethod
    def clean(cls, v: list[str]) -> list[str]:
        out = []
        for q in (x.strip() for x in v):
            if q and q.lower() not in (o.lower() for o in out):
                out.append(q)
        if not out:
            raise ValueError("Keep at least one question")
        return out
