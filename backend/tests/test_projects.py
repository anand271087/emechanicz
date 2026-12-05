import io
from datetime import date, datetime

import pytest
from openpyxl import Workbook, load_workbook

from app.services import project_import, projects as svc
from tests.fakes import make_client

P = "/api/v1/projects"
TODAY = date(2026, 12, 7)


@pytest.fixture(autouse=True)
def fixed_today(monkeypatch):
    monkeypatch.setattr(svc, "today_ist", lambda: TODAY)
    monkeypatch.setattr(project_import, "today_ist", lambda: TODAY)


def seed(db):
    db.tables["customers"] += [{"id": "c1", "company_name": "Northwind Motors Pvt Ltd"}]
    db.tables["customer_pos"] += [{"id": "cp1", "customer_id": "c1", "po_no": "NW-100", "po_date": "2026-11-02",
                                   "amount": 250000, "currency": "INR", "project_name": "EOL tester", "status": "received"}]
    db.tables["people"] += [{"id": "ravi", "name": "Ravi", "team": "Design", "active": True},
                            {"id": "asha", "name": "Asha", "team": "Assembly", "active": True},
                            {"id": "kiran", "name": "Kiran", "team": "Wiring", "active": True}]


def test_create_starts_with_template_stages_and_links_customer_po():
    c, db = make_client(role="user", modules=["projects"])
    seed(db)
    r = c.post(P, json={"title": "EOL tester", "customer_po_id": "cp1", "due_on": "2026-12-01",
                        "items": [{"description": "EOL fixture", "qty": 2}, {"description": " "}]})
    assert r.status_code == 201, r.text
    p = r.json()
    assert (p["customer_id"], p["customer_po_no"], p["po_date"], p["amount"]) == ("c1", "NW-100", "2026-11-02", 250000)
    assert [s["name"] for s in p["stages"]] == ["Design", "CNC activity", "Assembly", "Shipment"]
    assert [x["name"] for x in p["stages"][0]["steps"]] == ["Concept", "2D drawing", "3D drawing"]
    assert len(p["items"]) == 1 and p["current_stage"]["name"] == "Design" and p["progress"] == 0
    assert p["overdue"] and p["days_left"] == -6
    # A typed PO number links to the saved customer PO.
    t = c.post(P, json={"title": "Spare", "customer_id": "c1", "customer_po_no": " nw-100 "}).json()
    assert t["customer_po_id"] == "cp1"


def test_stage_updates_people_and_project_status():
    c, db = make_client(role="user", modules=["projects"])
    seed(db)
    p = c.post(P, json={"title": "Jig", "customer_id": "c1"}).json()
    design, cnc, asm, ship = (s["id"] for s in p["stages"])
    r = c.patch(f"{P}/{p['id']}/stages/{design}", json={
        "status": "in_progress", "start_on": "2026-12-01", "end_on": "2026-12-10",
        "people": [{"person_id": "ravi"}, {"person_id": "asha", "start_on": "2026-12-08", "end_on": "2026-12-09"},
                   {"person_id": "ravi"}]}).json()
    assert r["status"] == "in_progress" and r["current_stage"]["people"] == ["Asha", "Ravi"]
    ravi = next(x for x in r["stages"][0]["people"] if x["name"] == "Ravi")
    assert (ravi["from"], ravi["to"]) == ("2026-12-01", "2026-12-10")
    assert c.patch(f"{P}/{p['id']}/stages/{design}", json={"people": [{"person_id": "nobody"}]}).status_code == 422
    assert c.patch(f"{P}/{p['id']}/stages/{design}", json={"start_on": "2026-12-11"}).status_code == 422

    r = c.patch(f"{P}/{p['id']}/stages/{design}", json={"done_on": "2026-12-05"}).json()
    assert r["stages"][0]["status"] == "done" and r["current_stage"]["name"] == "CNC activity"
    c.patch(f"{P}/{p['id']}/stages/{cnc}", json={"status": "skipped"})
    c.patch(f"{P}/{p['id']}/stages/{asm}", json={"status": "done"})
    r = c.patch(f"{P}/{p['id']}/stages/{ship}", json={"status": "done", "done_on": "2026-12-06"}).json()
    assert r["status"] == "completed" and r["completed_on"] == "2026-12-07" and r["progress"] == 100
    assert r["current_stage"] is None
    r = c.patch(f"{P}/{p['id']}/stages/{ship}", json={"status": "in_progress"}).json()
    assert r["status"] == "in_progress" and r["completed_on"] is None

    # Filters: by person, by current stage, by search.
    assert [x["title"] for x in c.get(P, params={"person_id": "asha"}).json()] == ["Jig"]
    assert c.get(P, params={"person_id": "kiran"}).json() == []
    assert [x["title"] for x in c.get(P, params={"stage": "shipment"}).json()] == ["Jig"]
    assert [x["title"] for x in c.get(P, params={"search": "northwind asha"}).json()] == ["Jig"]


def test_resources_and_day_view():
    c, db = make_client(role="user", modules=["projects"])
    seed(db)
    p = c.post(P, json={"title": "Jig", "customer_id": "c1"}).json()
    design, cnc = p["stages"][0]["id"], p["stages"][1]["id"]
    c.patch(f"{P}/{p['id']}/stages/{design}", json={"start_on": "2026-12-01", "end_on": "2026-12-04",
                                                     "people": [{"person_id": "ravi"}]})
    c.patch(f"{P}/{p['id']}/stages/{cnc}", json={"status": "in_progress", "people": [{"person_id": "asha"}]})
    week = c.get(f"{P}/resources", params={"start": "2026-12-07", "end": "2026-12-13"}).json()["people"]
    assert [(r["name"], [w["stage"] for w in r["work"]]) for r in week] == \
        [("Asha", ["CNC activity"]), ("Ravi", []), ("Kiran", [])]  # busy first, then by team; Ravi's design ended on the 4th
    day = c.get(f"{P}/resources", params={"start": "2026-12-03", "end": "2026-12-03"}).json()["people"]
    assert next(r for r in day if r["name"] == "Ravi")["work"][0]["customer"] == "Northwind Motors Pvt Ltd"
    assert c.get(f"{P}/resources", params={"start": "2026-01-01", "end": "2026-12-31"}).status_code == 422


def test_full_edit_replaces_stages_and_members_cant_delete():
    c, db = make_client(role="user", modules=["projects"])
    seed(db)
    p = c.post(P, json={"title": "Jig", "customer_id": "c1"}).json()
    keep = p["stages"][0]
    body = {"title": "Jig v2", "customer_id": "c1", "stages": [
        {"id": keep["id"], "name": "Design", "status": "done", "steps": [{"name": "Concept", "done": True}],
         "people": [{"person_id": "ravi"}]},
        {"name": "Testing", "people": [{"person_id": "kiran"}]}]}
    r = c.put(f"{P}/{p['id']}", json=body).json()
    assert [s["name"] for s in r["stages"]] == ["Design", "Testing"] and r["stages"][0]["id"] == keep["id"]
    assert r["status"] == "in_progress" and r["stages"][0]["done_on"] == "2026-12-07"
    assert len(db.tables["project_stages"]) == 2 and len(db.tables["project_assignments"]) == 2
    assert c.delete(f"{P}/{p['id']}").status_code == 403
    from app import deps
    from app.main import app
    app.dependency_overrides[deps.get_current_user] = lambda: deps.CurrentUser(id="boss", email="b@x", role="admin",
                                                                              modules=[])
    assert c.delete(f"{P}/{p['id']}").status_code == 204
    assert db.tables["project_assignments"] == [] and db.tables["project_stages"] == []


def test_stage_template_setting_is_validated():
    c, _ = make_client(role="admin")
    ok = [{"name": " Design ", "steps": ["Concept", " "]}, {"name": "Shipment"}]
    r = c.put("/api/v1/settings/project_stages", json={"value": ok})
    assert r.status_code == 200 and r.json()["value"] == [{"name": "Design", "steps": ["Concept"]},
                                                          {"name": "Shipment", "steps": []}]
    assert c.put("/api/v1/settings/project_stages", json={"value": []}).status_code == 422
    assert c.put("/api/v1/settings/project_stages", json={"value": [{"name": "A"}, {"name": "a"}]}).status_code == 422
    assert c.get(f"{P}/options").json()["stages"][0]["name"] == "Design"


def test_module_access():
    c, _ = make_client(role="user", modules=["quotations"])
    assert c.get(P).status_code == 403


# ---- the project list sheet ------------------------------------------------------------------

def sheet() -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.append([None] * 9 + ["Design", None, None, None, None, "CNC activity", None, "Assembly ", None, "REMARK"])
    ws.append(["Sno", "Customer ", "Project name ", "Qty", "PO No", "amount", "PO date ", "Project type ", "Status",
               "start date ", "End date ", "concept ", "2D Drawing ", "3D Drawing ", "Main Board", "Top plate ",
               "Start date", "End date", None])
    ws.append([1, "NORTHWIND MOTORS PRIVATE LIMITED", "Fixture A\nFixture B", "1\n2", "NW-100", 337879,
               datetime(2026, 9, 15), "New", "In progress", datetime(2026, 9, 20), datetime(2026, 10, 5),
               "Done", "Update needed by customer", None, "Pre-cut done", None, "NO", "NO", "Waiting on probes"])
    ws.append([2, "Contoso Labs", "Pneumatic fixture", "12\n6 delivered", 2000017161, 1808267.4, "18.11.2026",
               "buy and sell", "need to discuss", None, None, "26-10-2026 to 6-11-2026", None, None, None, None,
               None, None, None])
    ws.append([3, "Contoso Labs Pvt. Ltd.", "Jig", 1, "CL-2", None, "someday", "Reuseable", "Completed"])
    ws.append([None, None, None])
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def test_sheet_preview_then_save():
    c, db = make_client(role="admin")
    seed(db)
    rows = c.post(f"{P}/import/read", files={"file": ("tracking.xlsx", sheet())}).json()["rows"]
    assert len(rows) == 3
    a, b, d = rows
    assert (a["customer_id"], a["customer_po_id"], a["new_customer_po"]) == ("c1", "cp1", False)
    assert a["title"] == "Fixture A (+1 more)" and [(i["description"], i["qty"]) for i in a["items"]] == \
        [("Fixture A", 1), ("Fixture B", 2)]
    design = next(s for s in a["stages"] if s["name"] == "Design")
    assert (design["status"], design["start_on"], design["end_on"]) == ("done", "2026-09-20", "2026-10-05")
    assert [(x["name"], x["done"], x["note"]) for x in design["steps"]] == [
        ("concept", True, ""), ("2D Drawing", False, "Update needed by customer"), ("3D Drawing", False, "")]
    assert next(s for s in a["stages"] if s["name"] == "CNC activity")["status"] == "in_progress"
    assert next(s for s in a["stages"] if s["name"] == "Assembly")["status"] == "skipped"
    assert [s["name"] for s in a["stages"]] == ["Design", "CNC activity", "Assembly", "Shipment"]
    assert a["remarks"] == "Waiting on probes" and a["project_type"] == "new" and a["status"] == "in_progress"

    assert b["new_customer"] and b["po_no"] == "2000017161" and b["po_date"] == "2026-11-18"
    assert b["status"] == "on_hold" and b["remarks"].startswith("Need to discuss") and b["project_type"] == "buy_and_sell"
    assert b["items"][0]["qty"] == 12 and b["items"][0]["delivered_qty"] == 6
    bd = next(s for s in b["stages"] if s["name"] == "Design")
    assert (bd["start_on"], bd["end_on"]) == ("2026-10-26", "2026-11-06")
    assert d["project_type"] == "reusable" and d["problems"] and all(s["status"] == "done" for s in d["stages"])

    r = c.post(f"{P}/import/save", json={"rows": rows}).json()
    assert len(r["added"]) == 3 and r["customers_added"] == 1 and r["customer_pos_added"] == 2
    assert len([x for x in db.tables["customers"] if "Contoso" in x["company_name"]]) == 1  # same company, two spellings
    projects = c.get(P).json()
    done = next(p for p in projects if p["title"] == "Jig")
    assert done["status"] == "completed" and done["progress"] == 100
    # Uploading again skips what's already there.
    again = c.post(f"{P}/import/save", json={"rows": rows}).json()
    assert again["added"] == [] and len(again["skipped"]) == 3


def test_template_has_stage_groups_and_reads_back():
    c, db = make_client(role="admin")
    wb = load_workbook(io.BytesIO(c.get(f"{P}/template.xlsx").content))
    ws = wb.active
    assert ws["J1"].value == "Design" and ws["J2"].value == "Start date" and ws["L2"].value == "Concept"
    rows = c.post(f"{P}/import/read", files={"file": ("t.xlsx", c.get(f"{P}/template.xlsx").content)}).json()["rows"]
    assert rows[0]["customer"] == "Sample Customer Pvt Ltd" and len(rows[0]["items"]) == 2
    member, _ = make_client(role="user", modules=["projects"])
    assert member.post(f"{P}/import/save", json={"rows": rows}).status_code == 403


def test_customer_names_match_by_prefix():
    from app.services.project_import import company_key, find_company
    keys = {company_key(n): {"id": n} for n in ["Renault Nissan Technology Business Centre India P Ltd",
                                                 "Schneider Electric IT Business India Private Limited"]}
    assert find_company(keys, company_key("Renault Nissan Technology Business"))["id"].startswith("Renault")
    assert find_company(keys, company_key("SCHNEIDER ELETRIC IT PVT LTD")) is None  # too different to guess
