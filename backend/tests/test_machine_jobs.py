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

    summ = svc.summary(db)
    assert summ["cnc"]["requested"] == 1 and summ["cnc"]["late"] == 1 and summ["lathe"]["requested"] == 0
