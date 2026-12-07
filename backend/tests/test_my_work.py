from datetime import date

import pytest

from app.services import my_work as svc
from app.services import tasks as tasks_svc
from tests.fakes import make_client

TODAY = date(2026, 12, 9)  # Wednesday


@pytest.fixture(autouse=True)
def fixed_today(monkeypatch):
    for mod in (svc, tasks_svc):
        monkeypatch.setattr(mod, "today_ist", lambda: TODAY)


def seed(db):
    db.tables["people"] += [{"id": "me", "name": "Ravi", "team": "Assembly", "user_id": "u1", "active": True},
                            {"id": "other", "name": "Asha", "team": "Wiring", "user_id": "u2", "active": True}]
    db.tables["customers"].append({"id": "c1", "company_name": "Acme Motors"})
    db.tables["projects"] += [
        {"id": "pA", "title": "EOL tester", "status": "in_progress", "customer_id": "c1", "due_on": "2026-12-20", "customer_po_no": "PO-1"},
        {"id": "pB", "title": "Leak rig", "status": "completed", "customer_id": None, "completed_on": "2026-12-08"},
        {"id": "pC", "title": "Old jig", "status": "completed", "customer_id": None, "completed_on": "2026-10-02"},
        {"id": "pD", "title": "Not mine", "status": "completed", "customer_id": None, "completed_on": "2026-12-08"}]
    db.tables["project_stages"] += [
        {"id": "s1", "project_id": "pA", "sl_no": 1, "name": "Assembly", "status": "in_progress", "start_on": "2026-12-01", "end_on": "2026-12-05"},
        {"id": "s2", "project_id": "pA", "sl_no": 2, "name": "Wiring", "status": "not_started", "start_on": "2026-12-15", "end_on": None},
        {"id": "s3", "project_id": "pB", "sl_no": 1, "name": "Assembly", "status": "done", "done_on": "2026-12-07"},
        {"id": "s4", "project_id": "pC", "sl_no": 1, "name": "Assembly", "status": "done", "done_on": "2026-10-01"},
        {"id": "s5", "project_id": "pD", "sl_no": 1, "name": "Assembly", "status": "done", "done_on": "2026-12-08"}]
    db.tables["project_assignments"] += [
        {"id": "a1", "project_id": "pA", "stage_id": "s1", "person_id": "me"},
        {"id": "a2", "project_id": "pA", "stage_id": "s2", "person_id": "me", "start_on": "2026-12-16"},
        {"id": "a3", "project_id": "pB", "stage_id": "s3", "person_id": "me"},
        {"id": "a4", "project_id": "pC", "stage_id": "s4", "person_id": "me"},
        {"id": "a5", "project_id": "pD", "stage_id": "s5", "person_id": "other"}]
    db.tables["tasks"].append({"id": "t1", "person_id": "me", "title": "Fit cables", "project_id": "pA", "kind": "daily",
                               "start_on": "2026-12-09", "end_on": "2026-12-09", "status": "open", "assigned_by": "u9"})
    db.tables["task_logs"] += [{"id": "l1", "task_id": "t1", "person_id": "me", "on_date": "2026-12-09", "hours": 3},
                               {"id": "l2", "task_id": "t1", "person_id": "me", "on_date": "2026-12-07", "hours": 5},
                               {"id": "l3", "task_id": "t1", "person_id": "me", "on_date": "2026-12-05", "hours": 8}]
    db.tables["leave_requests"] += [
        {"id": "r1", "person_id": "me", "leave_type": "casual", "from_date": "2026-12-18", "to_date": "2026-12-18", "days": 1, "status": "approved"},
        {"id": "r2", "person_id": "me", "leave_type": "sick", "from_date": "2026-11-02", "to_date": "2026-11-02", "days": 1, "status": "approved"}]
    db.tables["material_requests"] += [{"id": "m1", "requested_by": "u1", "status": "to_procure"},
                                       {"id": "m2", "requested_by": "u1", "status": "received"}]


def test_my_work_shows_only_my_things():
    client, db = make_client(role="user", modules=["leave"], user_id="u1")
    seed(db)
    w = client.get("/api/v1/my-work").json()
    assert w["person"]["name"] == "Ravi"
    assert [(s["project"], s["stage"], s["open"], s["overdue"]) for s in w["stages"]][:2] == [
        ("EOL tester", "Assembly", True, True), ("EOL tester", "Wiring", True, False)]
    assert w["stages"][1]["from"] == "2026-12-16" and w["stages"][0]["customer"] == "Acme Motors"
    c = w["completed"]
    assert (c["projects"]["week"], c["projects"]["month"], c["projects"]["year"]) == (1, 1, 2)  # not "Not mine"
    assert (c["stages"]["week"], c["stages"]["year"]) == (1, 2)
    assert len(c["projects"]["weeks"]) == 8 and c["projects"]["weeks"][-1] == {"start": "2026-12-07", "count": 1}
    assert [m["month"] for m in c["projects"]["months"]] == ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]
    assert c["projects"]["months"][3]["count"] == 1 and c["open_projects"] == 1
    assert [p["title"] for p in c["recent"]] == ["Leak rig", "Old jig"]
    assert [t["title"] for t in w["tasks"]] == ["Fit cables"]
    assert w["week_hours"] == 8 and w["today_hours"] == 3
    assert [r["id"] for r in w["leave"]["upcoming"]] == ["r1"]
    assert next(b for b in w["leave"]["balances"] if b["leave_type"] == "casual")["taken"] == 1
    assert w["materials"] == {"to_procure": 1, "ordered": 0}
    assert w["machine_jobs"] is None  # never given a machine job


def test_my_machine_jobs_and_opening_them():
    client, db = make_client(role="user", modules=["leave"], user_id="u1")
    seed(db)
    base = {"part_name": "Pin", "material": "EN8 rod", "size": "Ø20 × 60 mm", "qty": 4, "unit": "Nos", "urgent": False,
            "needed_by": None, "project_id": None, "project_name": "", "customer_id": None, "completed_on": None,
            "requested_by": "u2", "requester_name": "Asha", "team": "design", "assigned_person_id": "me"}
    db.tables["machine_jobs"] += [
        {**base, "id": "j1", "machine": "cnc", "job_no": "CNC-001/26-27", "status": "accepted", "needed_by": "2026-12-12", "project_id": "pA"},
        {**base, "id": "j2", "machine": "lathe", "job_no": "LTH-001/26-27", "status": "on_hold", "urgent": True, "project_name": "Spare jig"},
        {**base, "id": "j3", "machine": "cnc", "job_no": "CNC-002/26-27", "status": "accepted", "needed_by": "2026-12-01"},
        {**base, "id": "j4", "machine": "cnc", "job_no": "CNC-003/26-27", "status": "completed", "completed_on": "2026-12-08"},
        {**base, "id": "j5", "machine": "cnc", "job_no": "CNC-004/26-27", "status": "accepted", "assigned_person_id": "other"}]
    db.tables["app_settings"].append({"key": "mfg_materials", "value": [
        {"name": "EN8 rod", "grade": "", "size": "Ø25 × 3000 mm", "qty": 6, "unit": "Bars", "counted_on": "2026-12-07"}]})
    db.tables["machine_jobs"][-1:-1] = [{**base, "id": "j6", "machine": "lathe", "job_no": "LTH-002/26-27", "status": "requested",
                                         "material": "Brass", "needed_by": "2026-12-30"}]
    m = client.get("/api/v1/my-work").json()["machine_jobs"]
    # Each open job shows what the store has of its material at the last weekly count.
    assert m["jobs"][0]["stock"] == {"qty": 6, "unit": "Bars", "counted_on": "2026-12-07", "size": "Ø25 × 3000 mm"}
    assert next(j for j in m["jobs"] if j["id"] == "j6")["stock"] is None  # not in the materials list
    db.tables["machine_jobs"] = [r for r in db.tables["machine_jobs"] if r["id"] != "j6"]
    m = client.get("/api/v1/my-work").json()["machine_jobs"]
    assert (m["open"], m["cnc"], m["lathe"], m["accepted"], m["on_hold"], m["late"], m["urgent"]) == (3, 2, 1, 2, 1, 1, 1)
    assert [j["job_no"] for j in m["jobs"]] == ["CNC-002/26-27", "LTH-001/26-27", "CNC-001/26-27"]
    assert m["jobs"][2]["project"] == "EOL tester" and m["jobs"][1]["project"] == "Spare jig" and m["jobs"][0]["late"]
    assert (m["completed"]["week"], m["completed"]["month"]) == (1, 1)
    # The machinist can open and add notes to jobs assigned to them, but not someone else's.
    assert client.get("/api/v1/manufacturing/jobs/j1").status_code == 200
    assert client.post("/api/v1/manufacturing/jobs/j1/notes", json={"text": "First piece OK"}).status_code in (200, 201)
    assert client.get("/api/v1/manufacturing/jobs/j5").status_code == 403


def test_my_work_without_people_link():
    client, db = make_client(role="user", modules=[], user_id="u5")
    seed(db)
    w = client.get("/api/v1/my-work").json()
    assert w["person"] is None and w["stages"] == [] and w["completed"] is None and w["materials"]["to_procure"] == 0
