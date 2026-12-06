from datetime import date

import pytest

from app import deps
from app.main import app
from app.services import machine_jobs as svc
from tests.fakes import FakeUser, make_client

M = "/api/v1/manufacturing"
TODAY = date(2026, 12, 9)


@pytest.fixture(autouse=True)
def fixed_today(monkeypatch):
    monkeypatch.setattr(svc, "today_ist", lambda: TODAY)


def seed(db):
    db.tables["people"] += [{"id": "p1", "name": "Ravi", "team": "Assembly", "user_id": "u1", "active": True},
                            {"id": "p2", "name": "Murugan", "team": "Machine shop", "user_id": "u9", "active": True}]
    db.tables["customers"] += [{"id": "c1", "company_name": "Acme Motors"}, {"id": "c2", "company_name": "Zen Drives"}]
    db.tables["projects"].append({"id": "pr1", "title": "EOL tester", "status": "in_progress", "customer_id": "c1"})
    db.auth.users.append(FakeUser("u9", "shop@example.com", name="Murugan"))


def as_user(uid, modules, role="user"):
    app.dependency_overrides[deps.get_current_user] = lambda: deps.CurrentUser(id=uid, role=role, modules=modules)


JOB = {"machine": "cnc", "project_id": "pr1", "part_name": " Locating  pin ", "drawing_no": "EOL-012",
       "material": "EN8", "size": "Ø20 × 60", "qty": 4, "needed_by": "2026-12-08", "urgent": True}


def test_member_raises_and_shop_handles():
    client, db = make_client(role="user", modules=["leave"], user_id="u1")
    seed(db)
    me = client.get(f"{M}/me").json()
    assert not me["can_manage"] and me["team"] == "assembly" and me["people"] == []
    assert [c["name"] for c in me["customers"]] == ["Acme Motors", "Zen Drives"]

    j = client.post(f"{M}/jobs", json={**JOB, "team": "assembly", "assigned_person_id": "p2"})
    assert j.status_code == 201
    j = j.json()
    assert j["job_no"] == "CNC-001/26-27" and j["part_name"] == "Locating pin" and j["customer"] == "Acme Motors"
    assert j["customer_id"] == "c1" and j["requester_name"] == "Ravi" and j["late"] and j["team"] == "assembly"
    assert j["assigned_person_id"] is None  # members can't assign
    lathe = client.post(f"{M}/jobs", json={**JOB, "machine": "lathe", "project_id": None, "customer_id": "c2",
                                          "project_name": "Gearbox rig"}).json()
    assert lathe["job_no"] == "LTH-001/26-27" and lathe["project_title"] == "Gearbox rig" and lathe["customer"] == "Zen Drives"
    assert client.post(f"{M}/jobs", json=JOB).json()["job_no"] == "CNC-002/26-27"
    assert client.post(f"{M}/jobs", json={**JOB, "part_name": " "}).status_code == 422
    assert client.post(f"{M}/jobs", json={**JOB, "machine": "mill"}).status_code == 422

    # Files and notes from the requester; others can't see the job.
    up = client.post(f"{M}/jobs/{j['id']}/files", files=[("files", ("pin.nc", b"G0 X0", "text/plain"))]).json()
    fid = up["files"][0]["id"]
    assert client.get(f"{M}/jobs/{j['id']}/files/{fid}").content == b"G0 X0"
    assert client.post(f"{M}/jobs/{j['id']}/notes", json={"text": "Drawing rev B attached"}).status_code == 201
    assert client.get(f"{M}/jobs", params={"machine": "cnc", "scope": "all"}).status_code == 403
    assert client.post(f"{M}/jobs/{j['id']}/status", json={"status": "accepted"}).status_code == 403
    as_user("u7", ["leave"])
    assert client.get(f"{M}/jobs/{j['id']}").status_code == 403
    assert client.get(f"{M}/jobs/{j['id']}/files/{fid}").status_code == 403

    # The machine shop accepts, assigns, completes and hands to the store.
    as_user("u9", ["manufacturing"])
    me = client.get(f"{M}/me").json()
    assert me["can_manage"] and [p["name"] for p in me["people"]] == ["Murugan", "Ravi"]
    jobs = client.get(f"{M}/jobs", params={"machine": "cnc", "scope": "all", "status": "open"}).json()
    assert sorted(x["job_no"] for x in jobs) == ["CNC-001/26-27", "CNC-002/26-27"]
    a = client.post(f"{M}/jobs/{j['id']}/status", json={"status": "accepted", "assigned_person_id": "p2"}).json()
    assert a["status"] == "accepted" and a["accepted_on"] == "2026-12-09" and a["assigned_name"] == "Murugan"
    assert client.post(f"{M}/jobs/{j['id']}/status", json={"status": "on_hold"}).status_code == 422
    assert client.post(f"{M}/jobs/{j['id']}/status", json={"status": "completed", "on_date": "2026-12-10"}).status_code == 422
    c = client.post(f"{M}/jobs/{j['id']}/status", json={"status": "completed"}).json()
    assert c["completed_on"] == "2026-12-09" and not c["late"]
    s = client.post(f"{M}/jobs/{j['id']}/status", json={"status": "given_to_store", "store_received_by": "Store - Kumar"}).json()
    assert s["status"] == "given_to_store" and s["stored_on"] == "2026-12-09" and s["store_received_by"] == "Store - Kumar"
    assert s["assigned_name"] == "Murugan" and len(s["notes_log"]) == 1

    # Back as the requester: accepted jobs are locked; another's note can't be deleted.
    as_user("u1", ["leave"])
    assert client.put(f"{M}/jobs/{j['id']}", json=JOB).status_code == 409
    assert client.delete(f"{M}/jobs/{j['id']}").status_code == 409
    nid = s["notes_log"][0]["id"]
    assert client.delete(f"{M}/jobs/{j['id']}/notes/{nid}").status_code == 200
    # A requested job can be edited (not moved to another machine) and deleted, files and all.
    assert client.put(f"{M}/jobs/{lathe['id']}", json={**JOB, "machine": "cnc"}).status_code == 422
    e = client.put(f"{M}/jobs/{lathe['id']}", json={**JOB, "machine": "lathe", "qty": 10}).json()
    assert e["qty"] == 10 and e["project_title"] == "EOL tester"
    client.post(f"{M}/jobs/{lathe['id']}/files", files=[("files", ("a.dxf", b"x", "application/octet-stream"))])
    assert client.delete(f"{M}/jobs/{lathe['id']}").status_code == 204
    assert all(f["job_id"] != lathe["id"] for f in db.tables["mj_files"])

    summ = svc.summary(db, "2026-12-01", "2026-12-31")
    m = summ["machines"]
    assert m["cnc"]["requested"] == 1 and m["cnc"]["late"] == 1 and m["lathe"]["requested"] == 0
    assert m["cnc"]["open"] == len([a for a in summ["attention"] if a["machine"] == "cnc"])


def test_dashboard_machine_shop():
    client, db = make_client(role="admin")
    db.tables["projects"].append({"id": "pr1", "title": "EOL tester", "status": "in_progress", "customer_id": None})
    db.tables["people"].append({"id": "p1", "name": "Murugan", "team": "", "active": True})
    def job(i, machine, status, **kw):
        db.tables["machine_jobs"].append({"id": f"j{i}", "machine": machine, "job_no": f"{machine.upper()}-{i:03d}/26-27",
            "part_name": f"Part {i}", "qty": 2, "unit": "Nos", "status": status, "urgent": False, "needed_by": None,
            "project_id": None, "project_name": "", "customer_id": None, "assigned_person_id": None,
            "completed_on": None, "stored_on": None, **kw})
    job(1, "cnc", "requested", needed_by="2026-12-20")
    job(2, "cnc", "accepted", needed_by="2026-12-01", project_id="pr1", assigned_person_id="p1")  # late
    job(3, "cnc", "on_hold", urgent=True, project_name="Spare jig")
    job(4, "cnc", "given_to_store", completed_on="2026-12-03", stored_on="2026-12-04")
    job(5, "lathe", "completed", completed_on="2026-11-20")  # before the period
    job(6, "lathe", "requested")
    s = svc.summary(db, "2026-12-01", "2026-12-31", TODAY)
    assert s["machines"]["cnc"] == {"open": 3, "requested": 1, "accepted": 1, "on_hold": 1, "late": 1, "urgent": 1,
                                    "completed": 1, "stored": 1}
    assert s["machines"]["lathe"]["open"] == 1 and s["machines"]["lathe"]["completed"] == 0
    first = s["attention"][0]
    assert [a["job_no"] for a in s["attention"]] == ["CNC-002/26-27", "CNC-003/26-27", "CNC-001/26-27", "LATHE-006/26-27"]
    assert first["late"] and first["project"] == "EOL tester" and first["machinist"] == "Murugan"
    assert s["attention"][1]["project"] == "Spare jig"
    assert s["by_machinist"] == [{"person_id": "p1", "name": "Murugan", "open": 1, "cnc": 1, "lathe": 0, "accepted": 1,
                                  "on_hold": 0, "late": 1, "urgent": 0, "completed": 0}]
    assert s["unassigned"] == 3
    d = client.get("/api/v1/dashboard", params={"period": "30d"}).json()
    assert d["manufacturing"]["machines"]["cnc"]["open"] == 3


def test_material_size_in_mm_list_and_requester():
    client, db = make_client(role="user", modules=["leave"], user_id="u1")
    seed(db)
    me = client.get(f"{M}/me").json()
    assert me["my_name"] == "Ravi" and me["requesters"] == ["Murugan", "Ravi"] and me["materials"] == []

    plate = client.post(f"{M}/jobs", json={**JOB, "material": "Bakelite board", "shape": "plate", "length_mm": 300,
                                           "width_mm": 200.5, "thickness_mm": 12, "dia_mm": 9, "size": "ignored"}).json()
    assert plate["size"] == "300 × 200.5 × 12 mm" and plate["dia_mm"] is None and plate["requester_name"] == "Ravi"
    rod = client.post(f"{M}/jobs", json={**JOB, "machine": "lathe", "material": "EN8 rod", "shape": "rod", "dia_mm": 50,
                                         "length_mm": 120, "width_mm": 5, "requester_name": " Asha  K "}).json()
    assert rod["size"] == "Ø50 × 120 mm" and rod["width_mm"] is None and rod["requester_name"] == "Asha K"
    typed = client.post(f"{M}/jobs", json={**JOB, "shape": ""}).json()
    assert typed["size"] == "Ø20 × 60" and typed["length_mm"] is None
    assert client.post(f"{M}/jobs", json={**JOB, "shape": "plate", "length_mm": 0}).status_code == 422
    # Editing keeps the requester unless a new name is given.
    e = client.put(f"{M}/jobs/{rod['id']}", json={**JOB, "machine": "lathe", "shape": "rod", "dia_mm": 40}).json()
    assert e["requester_name"] == "Asha K" and e["size"] == "Ø40 mm"

    # Only the manufacturing team keeps the materials list.
    lst = {"materials": [{"name": " FR4  board ", "grade": " FR4  1.6 ", "size": "1220 × 2440 mm", "shape": "plate"},
                         {"name": "FR4 board", "grade": "FR4 3.2", "shape": "plate"}, {"name": "Delrin rod", "shape": "rod"}]}
    assert client.put(f"{M}/materials", json=lst).status_code == 403
    as_user("u9", ["manufacturing"])
    assert client.put(f"{M}/materials", json=lst).json() == [
        {"name": "FR4 board", "grade": "FR4 1.6", "size": "1220 × 2440 mm", "shape": "plate"},
        {"name": "FR4 board", "grade": "FR4 3.2", "size": "", "shape": "plate"},
        {"name": "Delrin rod", "grade": "", "size": "", "shape": "rod"}]
    assert client.get(f"{M}/me").json()["materials"][0]["grade"] == "FR4 1.6"
    dup = {"materials": [{"name": "Nylon rod", "grade": "PA6", "shape": "rod"}, {"name": "nylon ROD", "grade": "pa6", "shape": "rod"}]}
    assert client.put(f"{M}/materials", json=dup).status_code == 422
    graded = client.post(f"{M}/jobs", json={**JOB, "material": "FR4 board", "grade": " FR4 1.6 "}).json()
    assert graded["grade"] == "FR4 1.6"


def test_workload_counts_completed_in_period_only():
    _, db = make_client(role="admin")
    db.tables["people"] += [{"id": "p1", "name": "Murugan", "team": "", "active": True},
                            {"id": "p2", "name": "Selvam", "team": "", "active": True},
                            {"id": "p3", "name": "Anbu", "team": "", "active": True}]
    base = {"part_name": "Pin", "qty": 1, "unit": "Nos", "urgent": False, "needed_by": None, "project_id": None, "project_name": "",
            "customer_id": None, "completed_on": None, "stored_on": None}
    db.tables["machine_jobs"] += [
        {**base, "id": "a", "machine": "lathe", "job_no": "LTH-001/26-27", "status": "on_hold", "urgent": True, "assigned_person_id": "p2"},
        {**base, "id": "b", "machine": "lathe", "job_no": "LTH-002/26-27", "status": "given_to_store", "assigned_person_id": "p2",
         "completed_on": "2026-12-02"},
        {**base, "id": "c", "machine": "cnc", "job_no": "CNC-001/26-27", "status": "completed", "assigned_person_id": "p3",
         "completed_on": "2026-11-02"},
        {**base, "id": "d", "machine": "cnc", "job_no": "CNC-002/26-27", "status": "completed", "assigned_person_id": "p1",
         "completed_on": "2026-12-05"},
    ]
    w = {x["name"]: x for x in svc.summary(db, "2026-12-01", "2026-12-31", TODAY)["by_machinist"]}
    assert set(w) == {"Selvam", "Murugan"}  # Anbu finished only before the period
    assert w["Selvam"]["open"] == 1 and w["Selvam"]["on_hold"] == 1 and w["Selvam"]["urgent"] == 1 and w["Selvam"]["completed"] == 1
    assert w["Murugan"]["open"] == 0 and w["Murugan"]["completed"] == 1
