from datetime import date
from typing import Literal

from pydantic import BaseModel, Field, field_validator

LeaveType = Literal["family_emergency", "sick", "casual", "others"]
LEAVE_TYPES = ("family_emergency", "sick", "casual", "others")


class PersonIn(BaseModel):
    name: str
    employee_code: str = Field("", max_length=40)  # e.g. ETS010113001
    team: str = ""
    designation: str = ""
    phone: str = ""
    email: str = ""
    address: str = ""
    dob: date | None = None
    emergency_contact: str = ""
    blood_group: str = Field("", max_length=10)
    joining_date: date | None = None
    user_id: str | None = None
    active: bool = True
    notes: str = ""

    @field_validator("name")
    @classmethod
    def name_required(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("Name is required")
        return " ".join(v.split())

    @field_validator("user_id")
    @classmethod
    def blank_is_none(cls, v: str | None) -> str | None:
        return v or None


class LeaveIn(BaseModel):
    leave_type: LeaveType
    from_date: date
    to_date: date
    reason: str = ""
    person_id: str | None = None   # the employee, picked from ETS People (empty = the caller's linked name)


class LeaveDecisionIn(BaseModel):
    approve: bool
    note: str = ""


class LeaveSettings(BaseModel):
    # Days per financial year per type; null = no limit.
    allowance: dict[LeaveType, float | None] = {"family_emergency": 3, "sick": 6, "casual": 12, "others": None}
    notice_days: int = Field(2, ge=0, le=60)
    weekly_off: list[int] = [6]     # Python weekday numbers: 6 = Sunday

    @field_validator("weekly_off")
    @classmethod
    def valid_days(cls, v: list[int]) -> list[int]:
        if any(d not in range(7) for d in v) or len(set(v)) == 7:
            raise ValueError("Weekly off days must be 0 (Mon) to 6 (Sun), and not every day")
        return sorted(set(v))
