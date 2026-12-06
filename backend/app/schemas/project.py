from datetime import date
from typing import Literal

from pydantic import BaseModel, Field, RootModel, field_validator, model_validator

ProjectStatus = Literal["not_started", "in_progress", "on_hold", "completed", "cancelled"]
ProjectType = Literal["new", "reusable", "service", "buy_and_sell", "other"]
StageStatus = Literal["not_started", "in_progress", "done", "skipped"]


def _clean(v: str) -> str:
    return " ".join((v or "").split())


class StageTemplate(BaseModel):
    """One stage in the project_stages setting: the stages a new project starts with."""
    name: str
    steps: list[str] = []

    @field_validator("name")
    @classmethod
    def name_required(cls, v: str) -> str:
        if not _clean(v):
            raise ValueError("Every stage needs a name")
        return _clean(v)

    @field_validator("steps")
    @classmethod
    def clean_steps(cls, v: list[str]) -> list[str]:
        return [_clean(s) for s in v if _clean(s)]


class ProjectStagesSetting(RootModel[list[StageTemplate]]):
    @model_validator(mode="after")
    def some_and_unique(self):
        names = [s.name.lower() for s in self.root]
        if not names:
            raise ValueError("Keep at least one stage")
        if len(set(names)) != len(names):
            raise ValueError("Two stages have the same name")
        return self


class ProjectItemIn(BaseModel):
    description: str
    qty: float | None = Field(None, ge=0)
    unit: str = "Nos"
    delivered_qty: float = Field(0, ge=0)


class StepIn(BaseModel):
    name: str
    done: bool = False
    note: str = ""


class AssignmentIn(BaseModel):
    person_id: str
    start_on: date | None = None
    end_on: date | None = None


class StageIn(BaseModel):
    id: str | None = None  # an existing stage of this project; None adds one
    name: str
    status: StageStatus = "not_started"
    start_on: date | None = None
    end_on: date | None = None
    done_on: date | None = None
    steps: list[StepIn] = []
    notes: str = ""
    people: list[AssignmentIn] = []

    @field_validator("name")
    @classmethod
    def name_required(cls, v: str) -> str:
        if not _clean(v):
            raise ValueError("Every stage needs a name")
        return _clean(v)


class ProjectIn(BaseModel):
    title: str
    customer_id: str | None = None
    customer_po_id: str | None = None
    customer_po_no: str = ""
    po_date: date | None = None
    amount: float | None = Field(None, ge=0)
    currency: Literal["INR", "USD"] = "INR"
    project_type: ProjectType = "new"
    status: ProjectStatus = "not_started"
    start_on: date | None = None
    due_on: date | None = None
    completed_on: date | None = None
    remarks: str = ""
    items: list[ProjectItemIn] = []
    # None on create: start with the stages from the project_stages setting.
    stages: list[StageIn] | None = None

    @field_validator("title")
    @classmethod
    def title_required(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("Give the project a name")
        return v.strip()


class ProjectPatchIn(BaseModel):
    """A quick change from the project list: only the fields sent are changed."""
    title: str | None = Field(None, max_length=300)
    customer_id: str | None = None
    po_date: date | None = None

    @field_validator("title")
    @classmethod
    def title_not_blank(cls, v: str | None) -> str | None:
        if v is not None and not v.strip():
            raise ValueError("Give the project a name")
        return " ".join(v.split()) if v is not None else None


class CurrentStageIn(BaseModel):
    """The stage the project is at now; null means every stage is done."""
    stage_id: str | None = None


class StageUpdateIn(BaseModel):
    """Quick change to one stage from the project page: status, dates, steps, people."""
    status: StageStatus | None = None
    start_on: date | None = None
    end_on: date | None = None
    done_on: date | None = None
    steps: list[StepIn] | None = None
    notes: str | None = None
    people: list[AssignmentIn] | None = None


class ProjectImportRow(BaseModel):
    """One reviewed row of the project list upload."""
    title: str
    customer: str
    customer_id: str | None = None
    po_no: str = ""
    po_date: date | None = None
    amount: float | None = None
    customer_po_id: str | None = None
    status: ProjectStatus = "not_started"
    project_type: ProjectType = "new"
    remarks: str = ""
    items: list[ProjectItemIn] = []
    stages: list[StageIn] = []


class ProjectImportIn(BaseModel):
    rows: list[ProjectImportRow]
