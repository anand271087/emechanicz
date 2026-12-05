from datetime import date

import pytest

from app.services import vendor_projects as svc
from tests.fakes import make_client

API = "/api/v1/vendor-projects"


@pytest.fixture
def ctx(monkeypatch):
    monkeypatch.setattr(svc, "today_ist", lambda: date(2026, 12, 6))
    c, db = make_client(role="admin")
    db.tables["vendors"].append({"id": "v1", "name": "SN Engg", "specialisation": "Machining", "location": "Peenya"})
    db.tables["customers"].append({"id": "c1", "company_name": "Siemens"})
    db.tables["customer_pos"].append({"id": "cp1", "customer_id": "c1", "po_no": "4500012345",
                                      "project_name": "ICT fixture", "status": "received"})
    return c, db


def body(**extra):
    return {"title": "Fixture plates", "vendor_id": "v1", "given_on": "2026-12-01", "due_on": "2026-12-20",
            "parts": [{"description": "base plate", "part_no": "BP-01", "qty": 4},
                      {"description": "Top plate", "qty": 2, "delivered_qty": 1}], **extra}


def create(c, **extra):
    r = c.post(API, json=body(**extra))
    assert r.status_code == 201, r.text
    return r.json()


def test_create_with_parts_progress_and_customer_po(ctx):
    c, _ = ctx
    p = create(c, customer_po_id="cp1")
    assert p["vendors"]["name"] == "SN Engg" and p["status"] == "not_started"
    assert [x["description"] for x in p["parts"]] == ["Base plate", "Top plate"]
    assert (p["total_qty"], p["delivered_qty"], p["progress"]) == (6, 1, 17)
    assert (p["customer_id"], p["project_name"], p["customer_po_no"]) == ("c1", "ICT fixture", "4500012345")
    assert p["days_left"] == 14 and not p["overdue"]


def test_typed_customer_po_links_and_validation(ctx):
    c, _ = ctx
    assert create(c, customer_id="c1", customer_po_no=" 4500012345 ")["customer_po_id"] == "cp1"
    assert c.post(API, json=body(title=" ")).status_code == 422
    assert c.post(API, json=body(vendor_id="nope")).status_code == 422
    assert c.post(API, json=body(due_on="2026-11-30")).status_code == 422
    bad = body()
    bad["parts"][1]["delivered_qty"] = 3
    assert "more than the quantity" in c.post(API, json=bad).json()["detail"]


def test_status_completion_and_overdue(ctx):
    c, _ = ctx
    p = create(c, due_on="2026-12-05", status="in_progress")
    assert p["overdue"] and p["days_left"] == -1
    assert [x["id"] for x in c.get(API, params={"status": "overdue"}).json()] == [p["id"]]
    done = c.put(f"{API}/{p['id']}", json=body(due_on="2026-12-05", status="completed")).json()
    assert done["completed_on"] == "2026-12-06" and not done["overdue"]
    assert c.get(API, params={"status": "overdue"}).json() == []
    assert c.get(API, params={"status": "open"}).json() == []
    reopened = c.put(f"{API}/{p['id']}", json=body(status="on_hold", completed_on=None)).json()
    assert reopened["status"] == "on_hold" and reopened["completed_on"] is None
    # A completion date marks it completed.
    assert c.put(f"{API}/{p['id']}", json=body(completed_on="2026-12-04")).json()["status"] == "completed"


def test_list_search_and_vendor_filter(ctx):
    c, db = ctx
    db.tables["vendors"].append({"id": "v2", "name": "Om Laser", "specialisation": "", "location": ""})
    a = create(c)
    create(c, title="Laser cut panels", vendor_id="v2", parts=[{"description": "Panel", "qty": 10}])
    assert [p["title"] for p in c.get(API, params={"search": "bp-01"}).json()] == ["Fixture plates"]
    assert [p["title"] for p in c.get(API, params={"vendor_id": "v2"}).json()] == ["Laser cut panels"]
    row = next(p for p in c.get(API).json() if p["id"] == a["id"])
    assert row["file_count"] == 0 and row["latest_note"] is None and "notes" not in row
    opts = c.get(f"{API}/options").json()
    assert [v["name"] for v in opts["vendors"]] == ["Om Laser", "SN Engg"] and opts["customer_pos"][0]["po_no"]


def test_notes_and_design_files(ctx):
    c, db = ctx
    p = create(c)
    r = c.post(f"{API}/{p['id']}/notes", json={"noted_on": "2026-12-04", "text": " Machining 60% "})
    assert r.status_code == 201 and r.json()["notes"][0]["text"] == "Machining 60%"
    c.post(f"{API}/{p['id']}/notes", json={"noted_on": "2026-12-05", "text": "Plates ready"})
    assert c.get(API).json()[0]["latest_note"]["text"] == "Plates ready"
    assert c.post(f"{API}/{p['id']}/notes", json={"noted_on": "2026-12-05", "text": " "}).status_code == 422

    r = c.post(f"{API}/{p['id']}/files", files=[("files", ("plate.step", b"STEP", "application/octet-stream")),
                                                ("files", ("plate.pdf", b"%PDF", "application/pdf"))])
    assert r.status_code == 201, r.text
    files = r.json()["files"]
    assert [f["name"] for f in files] == ["plate.step", "plate.pdf"]
    got = c.get(f"{API}/{p['id']}/files/{files[1]['id']}", params={"inline": True})
    assert got.content == b"%PDF" and got.headers["content-disposition"].startswith("inline")
    assert c.post(f"{API}/{p['id']}/files", files=[("files", ("e.dwg", b"", "x"))]).status_code == 400
    assert c.delete(f"{API}/{p['id']}/files/{files[0]['id']}").status_code == 204
    assert len(db.storage.buckets["vendor-project-files"]) == 1

    note = c.get(f"{API}/{p['id']}").json()["notes"][0]
    assert len(c.delete(f"{API}/{p['id']}/notes/{note['id']}").json()["notes"]) == 1
    assert c.delete(f"{API}/{p['id']}").status_code == 204
    assert db.tables["vp_parts"] == [] and db.tables["vp_files"] == [] and db.storage.buckets["vendor-project-files"] == {}
    assert c.get(f"{API}/{p['id']}").status_code == 404


def test_vendor_with_projects_cant_be_deleted(ctx):
    c, _ = ctx
    create(c)
    assert c.delete("/api/v1/vendors/v1").status_code == 409


def test_module_access_required():
    c, _ = make_client(role="user", modules=["quotations"])
    assert c.get(API).status_code == 403
    c, _ = make_client(role="user", modules=["subvendor_projects"])
    assert c.get(API).status_code == 200
