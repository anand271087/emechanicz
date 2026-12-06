from datetime import date
from typing import Literal

from pydantic import BaseModel, Field, field_validator


class TaskIn(BaseModel):
    person_id: str | None = None  # managers pick anyone; members always get their own
    title: str
    details: str = ""
    project_id: str | None = None
    kind: Literal["daily", "weekly"] = "daily"
    start_on: date
    end_on: date | None = None  # daily: the same day
    planned_hours: float | None = Field(None, gt=0, le=200)

    @field_validator("title")
    @classmethod
    def title_required(cls, v: str) -> str:
        v = " ".join(v.split())
        if not v:
            raise ValueError("Say what the task is")
        return v


class TaskDoneIn(BaseModel):
    done: bool = True


class TaskLogIn(BaseModel):
    on_date: date
    hours: float = Field(ge=0, le=24)  # 0 removes the day's entry
    note: str = ""
