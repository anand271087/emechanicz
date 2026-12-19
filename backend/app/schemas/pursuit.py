import re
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
    # Set from the form: open (quotation in progress), given (quotation given: open with the quotation step done),
    # lost or dropped (not pursued); None keeps it as it is.
    status: Literal["open", "given", "lost", "dropped"] | None = None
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
    """One requirement question with its answer (dates as YYYY-MM-DD, yes / no as "Yes" / "No")."""
    q: str
    a: str = ""
    key: str = ""
    hint: str = ""
    kind: Literal["text", "date", "yesno", "choice"] = "text"
    options: list[str] = []
    upload_kind: Literal["", "requirement", "drawing", "bom", "other"] = ""


class QuestionIn(BaseModel):
    key: str = ""
    q: str
    hint: str = ""
    kind: Literal["text", "date", "yesno", "choice"] = "text"
    options: list[str] = []
    upload_kind: Literal["", "requirement", "drawing", "bom", "other"] = ""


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
    """The list's Status dropdown: open (quotation in progress), given (quotation given), lost or dropped (not pursued)."""
    status: Literal["open", "given", "lost", "dropped"]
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
    """The question lists per kind of work: {fixture | ate | custom: [question, ...]}."""
    groups: dict[Literal["fixture", "ate", "custom"], list[QuestionIn]]

    @field_validator("groups")
    @classmethod
    def clean(cls, v: dict) -> dict:
        out = {}
        for g, qs in v.items():
            kept, seen = [], set()
            for q in qs:
                text = q.q.strip()
                if not text or text.lower() in seen:
                    continue
                seen.add(text.lower())
                key = q.key.strip() or re.sub(r"[^a-z0-9]+", "_", text.lower()).strip("_")[:30]
                opts = [o.strip() for o in q.options if o.strip()]
                if q.kind == "choice" and len(opts) < 2:
                    raise ValueError(f"Give at least two choices for: {text}")
                kept.append(q.model_copy(update={"q": text, "key": key, "hint": q.hint.strip(), "options": opts}))
            if not kept:
                raise ValueError("Keep at least one question in each list")
            out[g] = kept
        return out
