import io
from datetime import date, datetime

import pytest
from openpyxl import Workbook, load_workbook

from app.services import leave as leave_svc
from app.services.leave import count_days
from app.services.people import parse_date
from tests.fakes import make_client

P = "/api/v1/people"
L = "/api/v1/leave"
TODAY = date(2026, 12, 7)  # a Monday


@pytest.fixture(autouse=True)
def fixed_today(monkeypatch):
    monkeypatch.setattr(leave_svc, "today_ist", lambda: TODAY)


def xlsx(rows) -> bytes:
    wb = Workbook()
    for r in rows:
        wb.active.append(r)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


# ---- people -----------------------------------------------------------------------------------

def test_people_crud_duplicates_and_admin_only():
    c, _ = make_client(role="admin")
    r = c.post(P, json={"name": "  Ravi  Kumar ", "team": "Design", "dob": "1995-05-21", "user_id": ""})
    assert r.status_code == 201 and r.json()["name"] == "Ravi Kumar" and r.json()["user_id"] is None
    assert c.post(P, json={"name": "ravi kumar"}).status_code == 409
    pid = r.json()["id"]
    c.post(P, json={"name": "Asha", "user_id": "u9"})
    assert c.put(f"{P}/{pid}", json={"name": "Ravi Kumar", "user_id": "u9"}).status_code == 409
    assert c.put(f"{P}/{pid}", json={"name": "Ravi Kumar", "joining_date": "2024-06-01"}).json()["joining_date"] == "2024-06-01"
    assert c.post(P, json={"name": " "}).status_code == 422
    assert c.delete(f"{P}/{pid}").status_code == 204

    member, _ = make_client(role="user", modules=["leave"])
    assert member.get(P).status_code == 403


def test_parse_date_forms():
    assert parse_date(datetime(1990, 5, 21)) == "1990-05-21"
    assert parse_date("21-05-1990") == "1990-05-21"
    assert parse_date("21/5/90") == "1990-05-21"
    assert parse_date("1/6/24") == "2024-06-01"
    assert parse_date("1990-05-21") == "1990-05-21"
    assert parse_date("") is None and parse_date("soon") is None and parse_date("31-02-2020") is None


def test_import_template_export_round_trip_and_overwrite():
    c, db = make_client(role="admin")
    t = load_workbook(io.BytesIO(c.get(f"{P}/template.xlsx").content)).active
    assert [x.value for x in t[1]][:4] == ["Name", "Employee ID", "Team", "Designation"]
    assert "Blood group" in [x.value for x in t[1]]

    sheet = xlsx([["Employee name", "Dept", "Mobile", "DOB", "Date of joining", "Emergency contact number"],
                  ["Ravi Kumar", "Design", 9800000000, datetime(1995, 5, 21), "01-06-2024", "Father 9800000001"],
                  ["Asha", "Testing", "", "someday", "", ""], ["Ravi Kumar", "dup", "", "", "", ""]])
    r = c.post(f"{P}/import", files={"file": ("staff.xlsx", sheet)}, data={"mode": "merge"}).json()
    assert r["added"] == ["Ravi Kumar", "Asha"] and len(r["problems"]) == 1 and "someday" in r["problems"][0]
    ravi = next(p for p in db.tables["people"] if p["name"] == "Ravi Kumar")
    assert (ravi["phone"], ravi["dob"], ravi["joining_date"], ravi["team"]) == ("9800000000", "1995-05-21", "2024-06-01", "Design")

    # Export reads back unchanged.
    back = c.post(f"{P}/import", files={"file": ("p.xlsx", c.get(f"{P}/export.xlsx").content)},
                  data={"mode": "overwrite"}).json()
    assert back["added"] == [] and back["updated"] == [] and back["unchanged"] == 2

    # Merge ignores blank cells; overwrite empties them.
    blank = xlsx([["Name", "Team", "Phone"], ["Ravi Kumar", "", ""]])
    assert c.post(f"{P}/import", files={"file": ("p.xlsx", blank)}, data={"mode": "merge"}).json()["unchanged"] == 1
    assert c.post(f"{P}/import", files={"file": ("p.xlsx", blank)}, data={"mode": "overwrite"}).json()["updated"] == ["Ravi Kumar"]
    ravi = next(p for p in db.tables["people"] if p["name"] == "Ravi Kumar")
    assert ravi["team"] == "" and ravi["phone"] == "" and ravi["dob"] == "1995-05-21"
    assert c.post(f"{P}/import", files={"file": ("p.pdf", b"x")}).status_code == 400


def test_import_reads_the_hr_employee_list():
    c, db = make_client(role="admin")
    sheet = xlsx([["SL NO", "NAME", "EMPLOYEE ID", "DATE OF JOINING", "ADDRESS", "CONTACT NUMBER", "BLOOD GROUP", "GROUP", "E-MAIL ID"],
                  [1, "Rajkumar P", "ETS010113001", datetime(2013, 1, 1), "Thippasandra, Bangalore 560075", 9844561185, "O+", "Assembly",
                   "raj@example.com"],
                  [2, "Shiva Surya", " ETS091023019 ", datetime(2023, 10, 9), "", 7899821592, "O+", "CNC ", ""]])
    r = c.post(f"{P}/import", files={"file": ("staff.xlsx", sheet)}, data={"mode": "merge"}).json()
    assert r["added"] == ["Rajkumar P", "Shiva Surya"] and r["problems"] == []
    raj, shiva = sorted(db.tables["people"], key=lambda p: p["name"])
    assert (raj["employee_code"], raj["blood_group"], raj["team"], raj["phone"], raj["email"], raj["joining_date"]) == \
        ("ETS010113001", "O+", "Assembly", "9844561185", "raj@example.com", "2013-01-01")
    assert (shiva["employee_code"], shiva["team"]) == ("ETS091023019", "CNC")
    # Both fields go back out in the export and can be edited on the record.
    back = load_workbook(io.BytesIO(c.get(f"{P}/export.xlsx").content)).active
    head = [x.value for x in back[1]]
    assert back[2][head.index("Employee ID")].value == "ETS010113001" and back[2][head.index("Blood group")].value == "O+"
    saved = c.put(f"{P}/{raj['id']}", json={"name": "Rajkumar P", "employee_code": " ETS010113001 ", "blood_group": "B+"}).json()
    assert (saved["employee_code"], saved["blood_group"]) == ("ETS010113001", "B+")


# ---- leave ------------------------------------------------------------------------------------

def setup_people(db):
    db.tables["people"] += [{"id": "me", "name": "Ravi", "team": "Design", "user_id": "u1", "active": True},
                            {"id": "other", "name": "Asha", "team": "Testing", "user_id": None, "active": True}]


def ask(c, t="casual", f="2026-12-10", to="2026-12-11", **extra):
    return c.post(f"{L}/requests", json={"leave_type": t, "from_date": f, "to_date": to, **extra})


def test_count_days_skips_weekly_off():
    assert count_days(date(2026, 12, 12), date(2026, 12, 14), [6]) == 2   # Sat, (Sun), Mon
    assert count_days(date(2026, 12, 13), date(2026, 12, 13), [6]) == 0


def test_member_applies_with_notice_rule():
    c, db = make_client(role="user", modules=["leave"])
    assert ask(c).status_code == 422  # no name picked and not linked in People
    setup_people(db)
    r = ask(c, f="2026-12-08", to="2026-12-08")
    assert r.status_code == 422 and "at least 2 days" in r.json()["detail"] and "09-12-2026" in r.json()["detail"]
    assert ask(c, t="others", f="2026-12-08", to="2026-12-08").status_code == 422
    sick = ask(c, t="sick", f="2026-12-07", to="2026-12-07", reason="Fever")
    assert sick.status_code == 201 and sick.json()["status"] == "pending" and sick.json()["mine"]
    emergency = ask(c, t="family_emergency", f="2026-12-05", to="2026-12-05")  # after the fact is fine
    assert emergency.status_code == 201
    ok = ask(c, f="2026-12-09", to="2026-12-14")  # Wed..Mon, Sunday not counted
    assert ok.status_code == 201 and ok.json()["days"] == 5
    clash = ask(c, f="2026-12-14", to="2026-12-15")
    assert clash.status_code == 409 and "already has leave" in clash.json()["detail"]
    assert ask(c, f="2026-12-12", to="2026-12-10").status_code == 422
    assert ask(c, f="2026-12-13", to="2026-12-13").status_code == 422  # a Sunday only
    # A member may pick another employee's name: it still waits for an admin, and they can see and cancel it.
    other = ask(c, t="sick", f="2026-12-21", to="2026-12-21", person_id="other")
    assert other.status_code == 201 and other.json()["person_id"] == "other"
    assert other.json()["status"] == "pending" and other.json()["mine"]
    mine = c.get(f"{L}/me").json()
    casual = next(b for b in mine["balances"] if b["leave_type"] == "casual")
    assert (casual["allowance"], casual["pending"], casual["left"]) == (12, 5, 7)
    assert c.get(f"{L}/balances/other").status_code == 200
    assert [p["id"] for p in c.get(f"{L}/people").json()]  # the names to pick from
    assert {r["person_id"] for r in c.get(f"{L}/requests").json()} == {"me", "other"}
    assert c.post(f"{L}/requests/{other.json()['id']}/cancel").json()["status"] == "cancelled"


def test_member_without_a_login_link_picks_the_name():
    c, db = make_client(role="user", modules=["leave"], user_id="shared")
    setup_people(db)
    r = ask(c, t="sick", f="2026-12-07", to="2026-12-07", person_id="me")
    assert r.status_code == 201 and r.json()["status"] == "pending" and r.json()["person_name"] == "Ravi"
    # someone else's leave entered by another login isn't listed for this one
    db.tables["leave_requests"].append({**db.tables["leave_requests"][0], "id": "x2", "requested_by": "u9",
                                        "from_date": "2026-12-30", "to_date": "2026-12-30"})
    assert [x["id"] for x in c.get(f"{L}/requests").json()] == [r.json()["id"]]


def test_admin_approves_rejects_and_enters_for_others():
    admin, db = make_client(role="admin")
    setup_people(db)
    db.tables["people"][0]["user_id"] = "someone-else"
    r = ask(admin, f="2026-12-07", to="2026-12-07", person_id="other")  # admins aren't held to the notice
    assert r.status_code == 201 and r.json()["status"] == "approved"

    member, mdb = make_client(role="user", modules=["leave"])
    setup_people(mdb)
    lid = ask(member, f="2026-12-21", to="2026-12-31").json()["id"]
    from app import deps
    from app.main import app
    app.dependency_overrides[deps.get_current_user] = lambda: deps.CurrentUser(id="boss", email="b@x", role="admin",
                                                                              modules=[])
    pending = member.get(f"{L}/requests", params={"status": "pending"}).json()
    assert pending[0]["over_allowance"] is False and pending[0]["person_name"] == "Ravi"
    assert member.post(f"{L}/requests/{lid}/decide", json={"approve": False}).status_code == 422  # needs a reason
    ok = member.post(f"{L}/requests/{lid}/decide", json={"approve": True, "note": "Enjoy"}).json()
    assert ok["status"] == "approved" and ok["decided_by"] == "boss"
    assert member.post(f"{L}/requests/{lid}/decide", json={"approve": True}).status_code == 409
    cal = member.get(f"{L}/calendar", params={"start": "2026-12-01", "end": "2026-12-31"}).json()
    assert [x["person_name"] for x in cal] == ["Ravi"] and "reason" in cal[0]


def test_cancel_rules_and_calendar_privacy():
    c, db = make_client(role="user", modules=["leave"])
    setup_people(db)
    lid = ask(c, f="2026-12-21", to="2026-12-22", reason="Wedding").json()["id"]
    db.tables["leave_requests"].append({"id": "theirs", "person_id": "other", "leave_type": "sick", "from_date": "2026-12-08",
                                        "to_date": "2026-12-08", "days": 1, "reason": "private", "status": "approved"})
    cal = c.get(f"{L}/calendar", params={"start": "2026-12-01", "end": "2026-12-31"}).json()
    theirs = next(x for x in cal if x["id"] == "theirs")
    assert "reason" not in theirs and theirs["person_name"] == "Asha"
    assert c.post(f"{L}/requests/theirs/cancel").status_code == 403
    assert c.post(f"{L}/requests/{lid}/cancel").json()["status"] == "cancelled"
    assert c.post(f"{L}/requests/{lid}/cancel").status_code == 409
    # Approved leave that has started can't be withdrawn by the member.
    db.tables["leave_requests"].append({"id": "started", "person_id": "me", "leave_type": "sick", "from_date": "2026-12-07",
                                        "to_date": "2026-12-08", "days": 2, "reason": "", "status": "approved"})
    assert c.post(f"{L}/requests/started/cancel").status_code == 409
    assert c.get(f"{L}/calendar", params={"start": "2026-01-01", "end": "2026-12-31"}).status_code == 422


def test_leave_settings_are_editable_by_admin():
    c, _ = make_client(role="admin")
    v = {"allowance": {"family_emergency": 5, "sick": 8, "casual": 10, "others": None}, "notice_days": 3, "weekly_off": [5, 6]}
    assert c.put("/api/v1/settings/leave_settings", json={"value": v}).status_code == 200
    assert c.get(f"{L}/me").json()["settings"]["notice_days"] == 3
    bad = {**v, "weekly_off": [0, 1, 2, 3, 4, 5, 6]}
    assert c.put("/api/v1/settings/leave_settings", json={"value": bad}).status_code == 422


def test_leave_module_access():
    c, _ = make_client(role="user", modules=["quotations"])
    assert c.get(f"{L}/me").status_code == 403


# ---- company holidays -------------------------------------------------------------------------

def test_holiday_dates_read_in_many_forms():
    from app.services.holidays import to_date
    assert to_date(datetime(2027, 1, 26)) == "2027-01-26"
    assert to_date("26-01-2027") == to_date("26-Jan-2027") == to_date("26 January 2027") == "2027-01-26"
    assert to_date("January 26, 2027") == to_date("Tuesday, 26th January 2027") == "2027-01-26"
    assert to_date("26 Jan") is None and to_date("Republic Day") is None


def test_holiday_upload_skips_leave_days_and_shows_on_calendar():
    c, db = make_client(role="admin")
    sheet = xlsx([["Holiday list 2026"], ["S.No", "Date", "Day", "Occasion"],
                  [1, datetime(2026, 12, 25), "Friday", "Christmas"],
                  [2, "15-Dec-2026", "Tue", "Company day"],
                  [3, "1 Jan", "", "New Year"],
                  [4, "25-12-2026", "", "Xmas again"]])
    r = c.post(f"{L}/holidays/import", files={"file": ("hol.xlsx", sheet)}, data={"mode": "merge"}).json()
    assert r["added"] == ["Christmas", "Company day"]
    assert any("needs a year" in p for p in r["problems"]) and any("listed twice" in p for p in r["problems"])
    assert [h["name"] for h in c.get(f"{L}/holidays", params={"start": "2026-12-01", "end": "2026-12-31"}).json()] == \
        ["Company day", "Christmas"]
    # Renamed on upload; replace removes the year's dates the new file leaves out.
    again = xlsx([["Date", "Holiday"], ["25-12-2026", "Christmas Day"]])
    r = c.post(f"{L}/holidays/import", files={"file": ("h.xlsx", again)}, data={"mode": "replace"}).json()
    assert r["updated"] == ["Christmas Day"] and r["removed"] == ["Company day"]

    setup_people(db)
    # Mon 21 .. Sat 26 Dec: Christmas (Fri 25) isn't a leave day.
    lv = ask(c, t="sick", f="2026-12-21", to="2026-12-26", person_id="other")
    assert lv.status_code == 201 and lv.json()["days"] == 5
    assert ask(c, t="sick", f="2026-12-25", to="2026-12-25", person_id="me").status_code == 422
    assert any(h["name"] == "Christmas Day" for h in c.get(f"{L}/me").json()["holidays"])
    # Back out as Excel; export reads back unchanged.
    back = c.post(f"{L}/holidays/import", files={"file": ("h.xlsx", c.get(f"{L}/holidays/export.xlsx").content)}).json()
    assert back["unchanged"] == 1 and back["added"] == []


def test_holidays_typed_by_admin_only():
    c, _ = make_client(role="admin")
    h = c.post(f"{L}/holidays", json={"on_date": "2027-01-26", "name": " Republic  Day "}).json()
    assert h["name"] == "Republic Day"
    assert c.post(f"{L}/holidays", json={"on_date": "2027-01-26", "name": "Again"}).status_code == 409
    assert c.put(f"{L}/holidays/{h['id']}", json={"on_date": "2027-01-26", "name": "R-Day"}).json()["name"] == "R-Day"
    assert c.delete(f"{L}/holidays/{h['id']}").status_code == 204
    member, mdb = make_client(role="user", modules=["leave"])
    mdb.tables["holidays"].append({"id": "h", "on_date": "2027-01-26", "name": "R-Day"})
    assert member.get(f"{L}/holidays").json()[0]["name"] == "R-Day"
    assert member.post(f"{L}/holidays", json={"on_date": "2027-08-15", "name": "I-Day"}).status_code == 403
    assert member.delete(f"{L}/holidays/h").status_code == 403
