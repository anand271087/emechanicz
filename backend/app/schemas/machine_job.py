from datetime import date
from typing import Literal

from pydantic import BaseModel, Field, field_validator

Machine = Literal["cnc", "lathe"]
Team = Literal["design", "assembly", "other"]
JobStatus = Literal["requested", "accepted", "completed", "given_to_store", "on_hold", "cancelled"]
Shape = Literal["", "plate", "rod"]
MM = Field(None, gt=0, le=100_000)


class MaterialIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    grade: str = Field("", max_length=120)  # grade or part number, e.g. 6061-T6, SS304, FR4 1.6
    size: str = Field("", max_length=120)  # the stock size we keep, e.g. 1220 x 2440 x 10 mm
    shape: Literal["plate", "rod"] | None = None  # no longer asked for; kept on older entries
    machine: Literal["cnc", "lathe"] | None = None  # which machine's list it is on; None = both
    qty: float | None = Field(None, ge=0, le=1e7)  # quantity on hand; None keeps the last count
    unit: str = Field("", max_length=20)

    @field_validator("name")
    @classmethod
    def tidy(cls, v: str) -> str:
        v = " ".join(v.split())
        if not v:
            raise ValueError("A material needs a name")
        return v

    @field_validator("grade", "size")
    @classmethod
    def one_line(cls, v: str) -> str:
        return " ".join(v.split())


class MaterialsIn(BaseModel):
    materials: list[MaterialIn] = Field(max_length=300)


class StockCountIn(BaseModel):
    """The quantity of one listed material on hand, counted by the inventory lead."""
    name: str = Field(min_length=1, max_length=120)
    grade: str = Field("", max_length=120)
    qty: float = Field(ge=0, le=10_000_000)
    unit: str = Field("Nos", max_length=20)

    @field_validator("name", "grade", "unit")
    @classmethod
    def one_line(cls, v: str) -> str:
        return " ".join(v.split())


class StockCountsIn(BaseModel):
    counts: list[StockCountIn] = Field(min_length=1, max_length=300)


class JobIn(BaseModel):
    """A CNC or lathe job: what to make, for which customer and project, from what material, how many."""
    machine: Machine
    team: Team = "other"  # ignored: set from the requester's People team (department)
    customer_id: str | None = None
    project_id: str | None = None
    project_name: str = ""
    part_name: str
    drawing_no: str = ""
    material: str = ""
    grade: str = Field("", max_length=120)  # grade / part number of the material
    size: str = ""  # any extra size note; with mm sizes it is written from them
    shape: Shape = ""
    length_mm: float | None = MM
    width_mm: float | None = MM
    thickness_mm: float | None = MM
    dia_mm: float | None = MM
    requester_name: str = Field("", max_length=120)  # who asked for it; blank = the person raising the job
    qty: float = Field(gt=0, le=10_000_000)
    unit: str = "Nos"
    needed_by: date | None = None
    urgent: bool = False
    notes: str = ""
    # Only people who run the machines may assign a machinist; ignored for others.
    assigned_person_id: str | None = None

    @field_validator("part_name")
    @classmethod
    def part_required(cls, v: str) -> str:
        v = " ".join(v.split())
        if not v:
            raise ValueError("Say what part is to be made")
        return v[:300]

    @field_validator("project_name", "drawing_no", "material", "grade", "size", "requester_name")
    @classmethod
    def one_line(cls, v: str) -> str:
        return " ".join(v.split())[:300]

    @field_validator("unit")
    @classmethod
    def unit_default(cls, v: str) -> str:
        return v.strip() or "Nos"


class JobStatusIn(BaseModel):
    status: JobStatus
    note: str = ""
    on_date: date | None = None  # defaults to today
    store_received_by: str = ""  # for given_to_store
    assigned_person_id: str | None = None  # kept when not sent with accepted


class WorkStatusIn(BaseModel):
    """The machinist's own status for a job."""
    work_status: Literal["not_started", "in_progress", "completed"]


class JobNoteIn(BaseModel):
    text: str = Field(min_length=1, max_length=2000)
    on_date: date | None = None

    @field_validator("text")
    @classmethod
    def not_blank(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("Write the update")
        return v.strip()
