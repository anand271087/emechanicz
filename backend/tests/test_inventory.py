import io
from datetime import date

import pytest
from openpyxl import Workbook, load_workbook

from app.services import inventory as svc
from app.services import dashboard as dash_svc
from app.services import purchase_orders as po_svc
from tests.fakes import make_client

I = "/api/v1/inventory"
TODAY = date(2026, 12, 9)


@pytest.fixture(autouse=True)
def fixed_today(monkeypatch):
    monkeypatch.setattr(svc, "today_ist", lambda: TODAY)
    monkeypatch.setattr(po_svc, "today_ist", lambda: TODAY)
    monkeypatch.setattr(dash_svc, "today_ist", lambda: TODAY)


def item(c, name, **extra):
    r = c.post(f"{I}/items", json={"name": name, **extra})
    assert r.status_code == 201, r.text
    return r.json()


def test_items_moves_and_stock_states():
    c, db = make_client(role="user", modules=["inventory"])
    db.tables["people"].append({"id": "p1", "name": "Ravi", "user_id": None})
    db.tables["projects"].append({"id": "pr1", "title": "EOL tester", "status": "in_progress", "customer_id": None})
    bolt = item(c, " M6  bolt ", code="FAS-01", unit="Nos", category="Fasteners", min_qty=50)
    assert bolt["name"] == "M6 bolt" and bolt["on_hand"] == 0 and bolt["state"] == "out"
    assert c.post(f"{I}/items", json={"name": "m6 BOLT"}).status_code == 409
    assert c.post(f"{I}/items", json={"name": "Other", "code": "fas-01"}).status_code == 409

    mv = lambda **b: c.post(f"{I}/moves", json={"item_id": bolt["id"], "on_date": "2026-12-08", **b})
    assert mv(kind="opening", qty=100).json()["on_hand"] == 100
    assert mv(kind="issue", qty=30).status_code == 422  # no project, no note
    r = mv(kind="issue", qty=60, project_id="pr1", person_id="p1")
    assert r.json()["on_hand"] == 40 and r.json()["state"] == "low"
    assert mv(kind="issue", qty=41, project_id="pr1").status_code == 422  # only 40
    assert mv(kind="return", qty=5, project_id="pr1").json()["on_hand"] == 45
    assert mv(kind="adjust", qty=45).status_code == 422  # matches already
    got = mv(kind="adjust", qty=43, note="count").json()
    assert got["on_hand"] == 43 and got["moves"][0]["qty"] == -2 and got["moves"][0]["kind_label"] == "Stock-take adjustment"
    assert got["moves"][-1]["balance"] == 100 and got["moves"][0]["balance"] == 43
    assert mv(kind="in", qty=1, on_date="2026-12-10").status_code == 422  # future
    assert c.post(f"{I}/moves", json={"item_id": bolt["id"], "kind": "dc_out", "qty": 1, "on_date": "2026-12-08"}).status_code == 422

    listed = c.get(f"{I}/items", params={"state": "attention"}).json()
    assert [i["name"] for i in listed] == ["M6 bolt"]
    assert c.get(f"{I}/items", params={"search": "fas-"}).json()[0]["on_hand"] == 43
    # Project page: net issued per item.
    mats = c.get(f"/api/v1/projects/pr1/materials").status_code  # projects module not granted
    assert mats == 403
    m = svc.project_materials(db, "pr1")
    assert m["issued"] == [{"item_id": bolt["id"], "code": "FAS-01", "name": "M6 bolt", "unit": "Nos", "qty": 55}]
    # Deleting: an item with moves can only be made inactive; a manual move can be removed.
    assert c.delete(f"{I}/items/{bolt['id']}").status_code == 409
    adj = got["moves"][0]["id"]
    assert c.delete(f"{I}/moves/{adj}").json()["on_hand"] == 45
    c.put(f"{I}/items/{bolt['id']}", json={**{k: bolt[k] for k in ("code", "name", "unit", "category", "location", "notes")},
                                           "min_qty": 10, "active": False})
    assert c.get(f"{I}/items").json() == [] and len(c.get(f"{I}/items", params={"state": "inactive"}).json()) == 1
    opts = c.get(f"{I}/options").json()
    assert [p["title"] for p in opts["projects"]] == ["EOL tester"] and opts["people"] == [{"id": "p1", "name": "Ravi"}]
    assert opts["categories"] == ["Fasteners"]
    # Options for pickers: active items only, and open to anyone signed in.
    assert c.get("/api/v1/stock-options").json() == []


def test_po_receipt_adds_stock_and_receipt_delete_removes_it():
    c, db = make_client(role="admin")
    plate = item(c, "Aluminium plate", unit="sheet")
    vid = c.post("/api/v1/vendors", json={"name": "Steel House"}).json()["id"]
    po = c.post("/api/v1/purchase-orders", json={"po_no": "ETS/PO/001/26-27", "po_date": "2026-12-03", "vendor_id": vid,
                                                 "gst_percent": 18, "items": [{"description": "Plate 10mm", "qty": 5, "unit_price": 100},
                                                                              {"description": "Freight", "qty": 1, "unit_price": 50}]}).json()
    line, freight = po["items"][0]["id"], po["items"][1]["id"]
    c.post(f"/api/v1/purchase-orders/{po['id']}/approve")
    bad = {"received_on": "2026-12-05", "lines": [{"item_id": line, "qty": 2, "stock_item_id": "nope"}]}
    assert c.post(f"/api/v1/purchase-orders/{po['id']}/receipts", json=bad).status_code == 422
    r = c.post(f"/api/v1/purchase-orders/{po['id']}/receipts", json={
        "received_on": "2026-12-05", "lines": [{"item_id": line, "qty": 2, "stock_item_id": plate["id"]}, {"item_id": freight, "qty": 1}]}).json()
    got = c.get(f"{I}/items/{plate['id']}").json()
    assert got["on_hand"] == 2 and got["moves"][0]["po_no"] == "ETS/PO/001/26-27" and got["moves"][0]["kind"] == "po_receipt"
    # The line remembers its item: the next receipt adds stock without picking again.
    c.post(f"/api/v1/purchase-orders/{po['id']}/receipts", json={"received_on": "2026-12-06", "lines": [{"item_id": line, "qty": 3}]})
    assert c.get(f"{I}/items/{plate['id']}").json()["on_hand"] == 5
    # PO-made movements can't be deleted from Inventory; deleting the goods-received entry takes them away.
    mid = c.get(f"{I}/items/{plate['id']}").json()["moves"][0]["id"]
    assert c.delete(f"{I}/moves/{mid}").status_code == 409
    c.delete(f"/api/v1/purchase-orders/{po['id']}/receipt-entries/{r['grn_id']}")
    assert c.get(f"{I}/items/{plate['id']}").json()["on_hand"] == 3
    assert len(db.tables["stock_moves"]) == 1


def test_outward_dc_takes_stock_out_and_returnable_puts_it_back():
    c, db = make_client(role="admin")
    fixture = item(c, "Programming fixture")
    c.post(f"{I}/moves", json={"item_id": fixture["id"], "kind": "opening", "qty": 3, "on_date": "2026-12-01"})
    cust = db.table("customers").insert({"company_name": "Acme"}).execute().data[0]["id"]
    body = {"direction": "outward", "dc_no": "ETS-DC-001/26-27", "dc_date": "2026-12-03", "dc_type": "returnable",
            "party_type": "customer", "customer_id": cust, "party_name": "Acme", "expected_return_date": "2026-12-20",
            "items": [{"description": "Programming fixture", "qty": 2, "stock_item_id": fixture["id"]}, {"description": "Pallet", "qty": 1}]}
    dc = c.post("/api/v1/delivery-challans", json=body).json()
    assert dc["items"][0]["stock_item_id"] == fixture["id"]
    assert c.get(f"{I}/items/{fixture['id']}").json()["on_hand"] == 1
    body["items"][0]["qty"] = 1  # editing rebuilds the movement
    c.put(f"/api/v1/delivery-challans/{dc['id']}", json=body)
    assert c.get(f"{I}/items/{fixture['id']}").json()["on_hand"] == 2
    c.put(f"/api/v1/delivery-challans/{dc['id']}/returned", json={"returned_on": "2026-12-08"})
    got = c.get(f"{I}/items/{fixture['id']}").json()
    assert got["on_hand"] == 3 and {m["kind"] for m in got["moves"]} == {"opening", "dc_out", "dc_return"}
    c.put(f"/api/v1/delivery-challans/{dc['id']}/returned", json={"returned_on": None})
    assert c.get(f"{I}/items/{fixture['id']}").json()["on_hand"] == 2
    # Inward challans never touch stock; deleting the DC removes its movements.
    inward = c.post("/api/v1/delivery-challans", json={**body, "direction": "inward", "dc_no": "ETS-IN-001/26-27"}).json()
    assert not any(m.get("dc_id") == inward["id"] for m in db.tables["stock_moves"])
    c.delete(f"/api/v1/delivery-challans/{dc['id']}")
    assert c.get(f"{I}/items/{fixture['id']}").json()["on_hand"] == 3


def test_fill_material_request_from_stock_and_dashboard():
    c, db = make_client(role="admin", user_id="u9")
    db.tables["people"].append({"id": "p1", "name": "Ravi", "user_id": "u1"})
    db.tables["projects"].append({"id": "pr1", "title": "EOL tester", "status": "in_progress", "customer_id": None})
    relay = item(c, "Relay 24V", min_qty=5)
    c.post(f"{I}/moves", json={"item_id": relay["id"], "kind": "in", "qty": 6, "on_date": "2026-12-09"})
    db.tables["material_requests"].append({"id": "m1", "requested_by": "u1", "person_id": "p1", "project_id": "pr1",
                                           "item": "24V relay", "qty": 4, "unit": "Nos", "status": "to_procure"})
    assert c.post(f"{I}/requests/m1/issue", json={"item_id": relay["id"], "qty": 7}).status_code == 422
    got = c.post(f"{I}/requests/m1/issue", json={"item_id": relay["id"], "qty": 4}).json()
    assert got["on_hand"] == 2 and got["moves"][0]["project_title"] == "EOL tester" and got["moves"][0]["person_name"] == "Ravi"
    req = db.tables["material_requests"][0]
    assert req["status"] == "received" and "from stock" in req["status_note"]
    assert c.post(f"{I}/requests/m1/issue", json={"item_id": relay["id"], "qty": 1}).status_code == 409
    mats = c.get("/api/v1/projects/pr1/materials").json()
    assert mats["issued"][0]["qty"] == 4 and mats["requests"][0]["item"] == "24V relay"

    dash = c.get("/api/v1/dashboard", params={"period": "30d"}).json()["inventory"]
    assert (dash["items"], dash["low"], dash["out"]) == (1, 1, 0)
    assert dash["attention"][0]["name"] == "Relay 24V" and dash["issues_by_project"] == [{"name": "EOL tester", "count": 1}]
    # Undoing the issue puts the request back on the list.
    c.delete(f"{I}/moves/{got['moves'][0]['id']}")
    assert db.tables["material_requests"][0]["status"] == "to_procure"


def _xlsx(rows):
    wb = Workbook()
    for r in rows:
        wb.active.append(r)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def test_excel_template_import_and_export_round_trip():
    c, db = make_client(role="admin")
    t = load_workbook(io.BytesIO(c.get(f"{I}/template.xlsx").content)).active
    assert [x.value for x in t[1]] == ["Item code", "Item name", "Part no", "Unit", "Category", "Location", "Minimum qty", "Stock", "Notes"]
    item(c, "Cable tie", code="CT-200", category="Consumables")
    file = _xlsx([["Stock list"], ["Code", "Description", "UOM", "Rack", "Reorder level", "Qty"],
                  ["CT-200", "Cable tie 200mm", "pack", "B2", 2, 7], ["", "Relay 24V", "Nos", "A1", "x", 3],
                  ["FAS-1", "M6 bolt", "Nos", "A2", 100, "1,250"], ["", "", "", "", "", ""]])
    rows = c.post(f"{I}/import/read", files={"file": ("stock.xlsx", file)}).json()
    assert [r["name"] for r in rows] == ["Cable tie 200mm", "Relay 24V", "M6 bolt"]
    assert rows[1]["problems"] == ["Minimum qty isn't a number"] and rows[2]["stock"] == 1250
    res = c.post(f"{I}/import/save", json={"rows": rows, "set_stock": True}).json()
    assert res == {"added": 1, "updated": 1, "adjusted": 1, "skipped": ["Row 4: Minimum qty isn't a number"]}
    listed = {i["name"]: i for i in c.get(f"{I}/items").json()}
    assert listed["Cable tie"]["unit"] == "pack" and listed["Cable tie"]["on_hand"] == 7 and listed["Cable tie"]["location"] == "B2"
    assert listed["M6 bolt"]["on_hand"] == 1250 and listed["M6 bolt"]["code"] == "FAS-1"
    back = svc.read_file(c.get(f"{I}/export.xlsx").content, "x.xlsx")
    assert {(r["name"], r.get("stock")) for r in back} == {("Cable tie", 7), ("M6 bolt", 1250)}
    again = c.post(f"{I}/import/save", json={"rows": back, "set_stock": True}).json()
    assert again == {"added": 0, "updated": 0, "adjusted": 0, "skipped": []}


def test_csv_with_id_rack_and_repeated_names():
    c, _ = make_client(role="admin")
    csv = ("ID,Name,Part Number,Category,Rack Number,Stock,Min Stock,Unit Price,Total Value,Status\n"
           "MEC-001,BEARING LM12UU,LM12UU / SKF,Mechanical,R2C7,23,10,0,0,In Stock\n"
           "MEC-002,BEARING LM12UU,,Mechanical,R2C10,452,10,0.7,316.4,In Stock\n"
           "ELE-003,FAN 24V DC,,Electrical,,0,5,0,0,Out of Stock\n").encode()
    rows = c.post(f"{I}/import/read", files={"file": ("inventory.csv", csv)}).json()
    assert [(r["code"], r["name"], r["location"]) for r in rows] == [
        ("MEC-001", "BEARING LM12UU", "R2C7"), ("MEC-002", "BEARING LM12UU (MEC-002)", "R2C10"), ("ELE-003", "FAN 24V DC", "")]
    assert rows[1]["stock"] == 452 and rows[2]["min_qty"] == 5 and rows[0]["part_no"] == "LM12UU / SKF"
    assert c.post(f"{I}/import/save", json={"rows": rows, "set_stock": False}).json()["added"] == 3
    saved = {i["code"]: i for i in c.get(f"{I}/items").json()}
    assert saved["MEC-001"]["part_no"] == "LM12UU / SKF" and saved["MEC-002"]["part_no"] == ""
    assert [i["code"] for i in c.get(f"{I}/items", params={"search": "skf"}).json()] == ["MEC-001"]
    # Uploading the same file again changes nothing: items are matched by their code.
    again = c.post(f"{I}/import/save", json={"rows": rows, "set_stock": True}).json()
    assert again == {"added": 0, "updated": 0, "adjusted": 0, "skipped": []}


def test_export_follows_the_list_filters():
    c, db = make_client(role="user", modules=["inventory"])
    item(c, "Cable tie", category="Consumables", min_qty=10)
    item(c, "M6 bolt", category="Fasteners")
    item(c, "Relay", category="Electrical", active=False)
    names = lambda r: {x["name"] for x in svc.read_file(r.content, "x.xlsx")}
    r = c.get(f"{I}/export.xlsx")
    assert names(r) == {"Cable tie", "M6 bolt"} and 'filename="Stock.xlsx"' in r.headers["content-disposition"]
    r = c.get(f"{I}/export.xlsx", params={"category": "consumables"})
    assert names(r) == {"Cable tie"} and 'filename="Stock - consumables.xlsx"' in r.headers["content-disposition"]
    r = c.get(f"{I}/export.xlsx", params={"state": "inactive"})
    assert names(r) == {"Relay"} and "Stock - Inactive.xlsx" in r.headers["content-disposition"]
    assert names(c.get(f"{I}/export.xlsx", params={"state": "out", "search": "bolt"})) == {"M6 bolt"}


def _png(w=1200, h=800, mode="RGB"):
    from PIL import Image
    buf = io.BytesIO()
    Image.new(mode, (w, h), (200, 30, 30, 128) if mode == "RGBA" else (200, 30, 30)).save(buf, "PNG")
    return buf.getvalue()


def test_item_photos_upload_view_and_delete():
    from PIL import Image
    c, db = make_client(role="user", modules=["inventory"], user_id="u1")
    it = item(c, "Proximity sensor", code="SEN-01")
    r = c.post(f"{I}/items/{it['id']}/images", files=[("files", ("front view.png", _png())), ("files", ("clear.png", _png(300, 600, "RGBA")))])
    assert r.status_code == 201, r.text
    imgs = r.json()["images"]
    assert [i["name"] for i in imgs] == ["front view.png", "clear.png"] and imgs[0]["uploaded_by"] == "u1"
    # The list carries the photos too: the first is the one shown.
    assert [i["id"] for i in c.get(f"{I}/items").json()[0]["images"]] == [i["id"] for i in imgs]
    full = c.get(f"{I}/items/{it['id']}/images/{imgs[0]['id']}")
    assert full.headers["content-type"] == "image/png" and full.content == _png()
    assert full.headers["content-disposition"].startswith("inline")
    thumb = c.get(f"{I}/items/{it['id']}/images/{imgs[0]['id']}", params={"thumb": True})
    assert thumb.headers["content-type"] == "image/jpeg" and Image.open(io.BytesIO(thumb.content)).size == (480, 320)
    assert c.get(f"{I}/items/{it['id']}/images/{imgs[0]['id']}", params={"download": True}).headers["content-disposition"].startswith("attachment")
    # Not a picture, or too big, is refused and nothing is stored.
    bad = c.post(f"{I}/items/{it['id']}/images", files=[("files", ("notes.png", b"hello"))])
    assert bad.status_code == 422 and "isn't a picture" in bad.json()["detail"]
    assert c.post(f"{I}/items/{it['id']}/images", files=[("files", ("big.jpg", b"x" * (svc.MAX_IMAGE_BYTES + 1)))]).status_code == 413
    assert len(db.storage.buckets[svc.IMG_BUCKET]) == 4  # two photos, two thumbnails
    # Only whoever added it (or an admin) deletes it.
    from app.deps import CurrentUser, get_current_user
    c.app.dependency_overrides[get_current_user] = lambda: CurrentUser(id="u2", modules=["inventory"])
    assert c.delete(f"{I}/items/{it['id']}/images/{imgs[0]['id']}").status_code == 403
    c.app.dependency_overrides[get_current_user] = lambda: CurrentUser(id="u1", modules=["inventory"])
    left = c.delete(f"{I}/items/{it['id']}/images/{imgs[0]['id']}").json()["images"]
    assert [i["name"] for i in left] == ["clear.png"] and len(db.storage.buckets[svc.IMG_BUCKET]) == 2
    # Deleting the item takes its photos with it.
    assert c.delete(f"{I}/items/{it['id']}").status_code == 204
    assert db.tables["stock_item_images"] == [] and db.storage.buckets[svc.IMG_BUCKET] == {}


def test_stock_options_carry_photos_for_any_member():
    c, db = make_client(role="user", modules=["inventory"], user_id="u1")
    it = item(c, "Proximity sensor", code="SEN-01", part_no="E2E-X5 / Omron")
    img = c.post(f"{I}/items/{it['id']}/images", files=[("files", ("front.png", _png()))]).json()["images"][0]
    from app.deps import CurrentUser, get_current_user
    c.app.dependency_overrides[get_current_user] = lambda: CurrentUser(id="u2", modules=["leave"])  # no Inventory
    assert c.get(f"{I}/items/{it['id']}/images/{img['id']}").status_code == 403
    opt = c.get("/api/v1/stock-options").json()[0]
    assert opt["part_no"] == "E2E-X5 / Omron" and opt["images"] == [{"id": img["id"], "name": "front.png"}]
    r = c.get(f"/api/v1/stock-options/{it['id']}/images/{img['id']}", params={"thumb": True})
    assert r.status_code == 200 and r.headers["content-type"] == "image/jpeg"
    assert c.get(f"/api/v1/stock-options/{it['id']}/images/nope").status_code == 404


def test_material_request_lines_show_their_stock_item_and_photos():
    c, db = make_client(role="admin", user_id="u9")
    db.tables["people"].append({"id": "p1", "name": "Ravi", "user_id": "u9"})
    relay = item(c, "Relay 24V", code="ELE-01", part_no="G2R-1 / Omron")
    bolt = item(c, "M6 bolt", code="FAS-01")
    item(c, "Old relay", part_no="G2R-1 / Omron", active=False)  # inactive items are never matched
    c.post(f"{I}/moves", json={"item_id": relay["id"], "kind": "in", "qty": 6, "on_date": "2026-12-09"})
    img = c.post(f"{I}/items/{relay['id']}/images", files=[("files", ("relay.png", _png()))]).json()["images"][0]
    base = {"requested_by": "u9", "person_id": "p1", "qty": 1, "unit": "Nos", "status": "to_procure", "urgent": False}
    db.tables["material_requests"] += [
        {**base, "id": "m1", "item": "24 V relay", "part_no": " g2r-1 / OMRON"},  # part no, case and spaces ignored
        {**base, "id": "m2", "item": "m6  BOLT"},                               # same name
        {**base, "id": "m3", "item": "Bolt, M6", "part_no": "fas-01"},            # our item code typed as the part no
        {**base, "id": "m4", "item": "Relay"},                                    # close is not enough
        {**base, "id": "m5", "item": "Something else", "status": "to_procure"}]
    c.post(f"{I}/moves", json={"item_id": bolt["id"], "kind": "in", "qty": 3, "on_date": "2026-12-09"})
    assert c.post(f"{I}/requests/m5/issue", json={"item_id": bolt["id"], "qty": 1}).status_code == 200  # issued: that item
    got = {r["id"]: r["stock"] for r in c.get("/api/v1/material-requests", params={"scope": "all"}).json()}
    assert got["m1"] == {"id": relay["id"], "code": "ELE-01", "name": "Relay 24V", "unit": "Nos", "on_hand": 6, "issued": False,
                         "images": [{"id": img["id"], "name": "relay.png"}]}
    assert got["m2"]["id"] == bolt["id"] and got["m3"]["id"] == bolt["id"] and got["m4"] is None
    assert got["m5"]["id"] == bolt["id"] and got["m5"]["issued"] is True
