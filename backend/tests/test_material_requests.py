from datetime import date

import pytest

from app import deps
from app.main import app
from app.services import material_requests as svc
from tests.fakes import FakeUser, make_client

M = "/api/v1/material-requests"
TODAY = date(2026, 12, 9)


@pytest.fixture(autouse=True)
def fixed_today(monkeypatch):
    monkeypatch.setattr(svc, "today_ist", lambda: TODAY)


def seed(db):
    db.tables["people"].append({"id": "p1", "name": "Ravi", "team": "Assembly", "user_id": "u1", "active": True})
    db.tables["customers"].append({"id": "c1", "company_name": "Acme Motors"})
    db.tables["projects"] += [{"id": "pr1", "title": "EOL tester", "status": "in_progress", "customer_id": "c1"},
                              {"id": "pr2", "title": "Old job", "status": "completed", "customer_id": None}]
    db.tables["vendors"].append({"id": "v1", "name": "Steel House"})
    db.tables["purchase_orders"].append({"id": "po1", "po_no": "ETS/PO/001/26-27", "status": "approved",
                                         "vendor_id": "v1", "created_at": "2026-12-01"})
    db.auth.users.append(FakeUser("u9", "buyer@example.com", name="Meena"))


def as_user(uid, modules, role="user"):
    app.dependency_overrides[deps.get_current_user] = lambda: deps.CurrentUser(id=uid, role=role, modules=modules)


def test_member_requests_and_buyer_procures():
    client, db = make_client(role="user", modules=["leave"], user_id="u1")
    seed(db)
    me = client.get(f"{M}/me").json()
    assert not me["can_procure"] and not me["can_issue"] and [p["title"] for p in me["projects"]] == ["EOL tester"] and me["pos"] == []

    r = client.post(M, json={"project_id": "pr1", "needed_by": "2026-12-08", "urgent": True, "notes": "for the jig",
                             "lines": [{"item": " M6  bolts ", "qty": 50}, {"item": "Aluminium plate", "specification": "6061, 10 mm",
                                                                         "qty": 2, "unit": "sheet"}]})
    assert r.status_code == 201
    rows = r.json()
    assert [x["item"] for x in rows] == ["M6 bolts", "Aluminium plate"]
    assert rows[0]["requester_name"] == "Ravi" and rows[0]["project_title"] == "EOL tester"
    assert rows[0]["customer"] == "Acme Motors" and rows[0]["unit"] == "Nos" and rows[0]["late"]
    assert client.post(M, json={"lines": []}).status_code == 422
    assert client.post(M, json={"project_id": "nope", "lines": [{"item": "x", "qty": 1}]}).status_code == 422

    # Members see only their own and can't open the buyers' list or change status.
    assert client.get(M, params={"scope": "all"}).status_code == 403
    assert client.post(f"{M}/{rows[0]['id']}/status", json={"status": "ordered"}).status_code == 403
    upd = client.put(f"{M}/{rows[0]['id']}", json={"item": "M6 bolts", "qty": 60, "project_id": "pr1", "urgent": True,
                                                      "needed_by": "2026-12-08", "notes": "for the jig"}).json()
    assert upd["qty"] == 60

    # A buyer sees everyone's, orders one against a PO, cancels the other with a reason.
    as_user("u9", ["purchase_orders"])
    me = client.get(f"{M}/me").json()
    assert me["can_procure"] and me["pos"][0]["po_no"] == "ETS/PO/001/26-27" and me["pos"][0]["vendor"] == "Steel House"
    todo = client.get(M, params={"scope": "all", "status": "open"}).json()
    assert len(todo) == 2 and todo[0]["urgent"]
    o = client.post(f"{M}/{rows[0]['id']}/status", json={"status": "ordered", "po_id": "po1"}).json()
    assert o["status"] == "ordered" and o["po_no"] == "ETS/PO/001/26-27" and o["handled_by_name"] == "Meena"
    assert o["status_on"] == "2026-12-09"
    got = client.post(f"{M}/{rows[0]['id']}/status", json={"status": "received"}).json()
    assert got["po_id"] == "po1" and not got["late"]  # keeps the PO; received isn't late
    assert client.post(f"{M}/{rows[1]['id']}/status", json={"status": "cancelled"}).status_code == 422
    assert client.post(f"{M}/{rows[1]['id']}/status", json={"status": "cancelled", "note": "In stock"}).status_code == 200
    assert client.post(f"{M}/{rows[1]['id']}/status", json={"status": "ordered", "po_id": "zzz"}).status_code == 422

    # Back as the member: an ordered line can't be edited or deleted any more.
    as_user("u1", ["leave"])
    mine = client.get(M).json()
    assert {x["status"] for x in mine} == {"received", "cancelled"}
    assert client.put(f"{M}/{rows[0]['id']}", json={"item": "x", "qty": 1}).status_code == 409
    assert client.delete(f"{M}/{rows[0]['id']}").status_code == 409
    # Someone else's request is off limits.
    as_user("u7", ["leave"])
    assert client.delete(f"{M}/{rows[1]['id']}").status_code == 403
    assert client.get(M).json() == []


def test_requester_without_people_link_and_summary():
    client, db = make_client(role="admin", user_id="u9")
    seed(db)
    r = client.post(M, json={"lines": [{"item": "Cable ties", "qty": 100}], "needed_by": "2026-12-01"}).json()
    assert r[0]["requester_name"] == "Meena" and r[0]["person_id"] is None and r[0]["project_title"] == ""
    client.post(M, json={"project_id": "pr1", "urgent": True, "lines": [{"item": "Relay", "qty": 4}]})
    s = svc.summary(db)
    assert s["to_procure"] == 2 and s["late"] == 1 and s["urgent"] == 1
    assert {(x["name"], x["count"]) for x in s["by_project"]} == {("No project", 1), ("EOL tester", 1)}
    assert client.delete(f"{M}/{r[0]['id']}").status_code == 204


def test_details_customer_typed_project_and_datasheets():
    client, db = make_client(role="user", modules=["leave"], user_id="u1")
    seed(db)
    db.tables["customers"].append({"id": "c2", "company_name": "Zen Drives"})
    me = client.get(f"{M}/me").json()
    assert [c["name"] for c in me["customers"]] == ["Acme Motors", "Zen Drives"]

    # A tracked project brings its customer.
    r = client.post(M, json={"summary": "  Fasteners  for the   jig ", "project_id": "pr1", "notes": "Any make is fine",
                             "lines": [{"item": "Hex bolt", "part_no": "M6x20 / Unbrako", "size": "M6 x 20",
                                        "grade": "SS304", "link": "www.example.com/bolt", "qty": 50},
                                       {"item": "Washer", "qty": 50}]}).json()
    assert [(x["line_no"], x["item"]) for x in r] == [(1, "Hex bolt"), (2, "Washer")]
    assert r[0]["batch_id"] == r[1]["batch_id"] and r[0]["summary"] == "Fasteners for the jig"
    assert r[0]["customer_id"] == "c1" and r[0]["customer"] == "Acme Motors"
    assert r[0]["part_no"] == "M6x20 / Unbrako" and r[0]["grade"] == "SS304" and r[0]["size"] == "M6 x 20"
    assert r[0]["link"] == "https://www.example.com/bolt" and r[0]["files"] == []

    # No tracked project: pick a customer and type the project.
    t = client.post(M, json={"customer_id": "c2", "project_name": "Gearbox test rig", "project_id": "",
                             "lines": [{"item": "Load cell", "link": "javascript:alert(1)", "qty": 1}]}).json()[0]
    assert t["customer"] == "Zen Drives" and t["project_title"] == "Gearbox test rig" and t["project_id"] is None
    assert t["link"].startswith("https://")
    assert client.post(M, json={"customer_id": "zz", "lines": [{"item": "x", "qty": 1}]}).status_code == 422

    # Datasheets: upload, read, delete; editing the header updates the other line of the same request.
    up = client.post(f"{M}/{r[0]['id']}/files", files=[("files", ("bolt.pdf", b"%PDF-1", "application/pdf"))]).json()
    assert [f["name"] for f in up["files"]] == ["bolt.pdf"]
    fid = up["files"][0]["id"]
    assert client.get(f"{M}/{r[0]['id']}/files/{fid}").content == b"%PDF-1"
    client.put(f"{M}/{r[0]['id']}", json={"item": "Hex bolt", "qty": 40, "summary": "Jig fasteners", "project_id": "pr1",
                                         "notes": "Any make is fine"})
    other = [x for x in client.get(M).json() if x["id"] == r[1]["id"]][0]
    assert other["summary"] == "Jig fasteners" and other["qty"] == 50

    as_user("u7", ["leave"])  # someone else can't see or change the datasheet
    assert client.get(f"{M}/{r[0]['id']}/files/{fid}").status_code == 403
    assert client.delete(f"{M}/{r[0]['id']}/files/{fid}").status_code == 403
    as_user("u9", ["purchase_orders"])  # a buyer can read it
    assert client.get(f"{M}/{r[0]['id']}/files/{fid}").status_code == 200
    as_user("u1", ["leave"])
    assert client.delete(f"{M}/{r[0]['id']}/files/{fid}").json()["files"] == []
    client.post(f"{M}/{r[0]['id']}/files", files=[("files", ("b.pdf", b"x", "application/pdf"))])
    assert client.delete(f"{M}/{r[0]['id']}").status_code == 204
    assert db.tables["mr_files"] == [] and db.storage.buckets["material-request-files"] == {}
