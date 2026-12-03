from datetime import date

import pytest

from app.services import delivery_challans as svc
from app.services.dc_document import dc_file_name, render_dc_html
from tests.fakes import make_client

API = "/api/v1/delivery-challans"


@pytest.fixture
def ctx(monkeypatch):
    monkeypatch.setattr(svc, "today_ist", lambda: date(2026, 12, 3))
    c, db = make_client(role="admin")
    cust = db.table("customers").insert({"company_name": "Enphase Solar Energy Pvt Ltd"}).execute().data[0]["id"]
    return c, db, cust


def body(cust, **extra):
    return {"direction": "outward", "dc_no": "ETS-DC-001/26-27", "dc_date": "2026-12-03", "dc_type": "non_returnable",
            "party_type": "customer", "customer_id": cust, "party_name": "Enphase Solar Energy Pvt Ltd",
            "party_address": "IndiQube Golf View\nBangalore", "kind_attn": "Mr. Suneel", "party_phone": "+91 91641 53522",
            "po_no": "ENUSA230294", "remarks": "Received in good condition",
            "items": [{"description": "wooden pallet", "qty": 2}, {"description": "Programming fixture", "qty": 1,
                                                                   "part_no": "PF-01"}], **extra}


def create(c, cust, **extra):
    r = c.post(API, json=body(cust, **extra))
    assert r.status_code == 201, r.text
    return r.json()


def test_numbers_per_direction_and_financial_year(ctx):
    c, _, cust = ctx
    assert c.get(f"{API}/next-no?direction=outward").json()["dc_no"] == "ETS-DC-001/26-27"
    assert c.get(f"{API}/next-no?direction=inward").json()["dc_no"] == "ETS-IN-001/26-27"
    create(c, cust)
    assert c.get(f"{API}/next-no?direction=outward").json()["dc_no"] == "ETS-DC-002/26-27"
    assert c.get(f"{API}/next-no?direction=inward").json()["dc_no"] == "ETS-IN-001/26-27"
    assert c.get(f"{API}/next-no?direction=outward&date=2027-04-01").json()["dc_no"] == "ETS-DC-001/27-28"
    r = c.post(API, json=body(cust))
    assert r.status_code == 409 and r.json()["detail"]["suggested_dc_no"] == "ETS-DC-002/26-27"


def test_create_items_and_document(ctx):
    c, db, cust = ctx
    dc = create(c, cust)
    assert [i["description"] for i in dc["items"]] == ["Wooden pallet", "Programming fixture"]
    assert (dc["total_qty"], dc["return_status"]) == (3.0, "")
    html = render_dc_html(svc.fetch_dc(db, dc["id"]), db.tables["app_settings"][0]["value"] | {"dc_defaults": {}})
    assert "Delivery Note No. ETS-DC-001/26-27" in html and "NON-RETURNABLE" in html and "Delivery To," in html
    assert "Kind Attn: Mr. Suneel (+91 91641 53522)" in html and "PO NO</td><td>: ENUSA230294" in html
    assert "Received in good condition" in html and "logo.png" in html and "Part No: PF-01" in html
    assert dc_file_name(dc) == "ETS-DC-001-26-27-Enphase Solar Energy Pvt Ltd.pdf"
    preview = c.post(f"{API}/preview?format=html", json=body(cust, dc_no="ETS-DC-009/26-27"))
    assert preview.status_code == 200 and "ETS-DC-009/26-27" in preview.text and len(db.tables["delivery_challans"]) == 1


def test_returnable_tracking(ctx):
    c, _, cust = ctx
    dc = create(c, cust, dc_type="returnable", expected_return_date="2026-12-01")
    assert dc["return_status"] == "overdue"
    assert [d["dc_no"] for d in c.get(f"{API}?return_status=overdue").json()] == ["ETS-DC-001/26-27"]
    r = c.put(f"{API}/{dc['id']}/returned", json={"returned_on": "2026-12-03"}).json()
    assert (r["return_status"], r["returned_on"]) == ("returned", "2026-12-03")
    plain = create(c, cust, dc_no="ETS-DC-002/26-27", expected_return_date="2026-12-10")
    assert plain["expected_return_date"] is None  # only returnable challans keep a return date
    assert c.put(f"{API}/{plain['id']}/returned", json={"returned_on": "2026-12-03"}).status_code == 409


def test_inward_with_indexed_reference_files(ctx):
    c, db, cust = ctx
    dc = create(c, cust, direction="inward", dc_no="ETS-IN-001/26-27", party_dc_no="SY/DC/778",
                party_dc_date="2026-12-01", remarks="Received the above material in good condition")
    r = c.post(f"{API}/{dc['id']}/files", data={"captions": ["Board photo", "Their DC"]},
               files=[("files", ("IMG_001.jpg", b"jpg", "image/jpeg")), ("files", ("their dc.pdf", b"%PDF", ""))])
    assert r.status_code == 201
    files = r.json()["files"]
    assert [(f["idx"], f["name"], f["caption"]) for f in files] == [(1, "IMG_001.jpg", "Board photo"), (2, "their dc.pdf", "Their DC")]
    c.delete(f"{API}/{dc['id']}/files/{files[0]['id']}")
    more = c.post(f"{API}/{dc['id']}/files", files=[("files", ("IMG_002.jpg", b"jpg2", "image/jpeg"))]).json()["files"]
    assert [f["idx"] for f in more] == [2, 3]  # indexes stay fixed
    assert c.put(f"{API}/{dc['id']}/files/{more[1]['id']}", json={"caption": "Damage on corner"}).json()["files"][1]["caption"] == "Damage on corner"
    assert c.get(f"{API}/{dc['id']}/files/{more[1]['id']}").content == b"jpg2"
    html = render_dc_html(svc.fetch_dc(db, dc["id"]), {"name": "Emechanicz"})
    assert "Inward No. ETS-IN-001/26-27" in html and "Received From," in html and "Reference index" in html
    assert "SY/DC/778 dt 01-12-2026" in html and "Damage on corner" in html
    assert c.delete(f"{API}/{dc['id']}").status_code == 204
    assert db.storage.buckets["dc-files"] == {} and db.tables["dc_files"] == []


def test_vendor_party_edit_and_access(ctx):
    c, db, cust = ctx
    vid = c.post("/api/v1/vendors", json={"name": "MR Enterprises"}).json()["id"]
    dc = create(c, cust, party_type="vendor", vendor_id=vid, party_name="MR Enterprises")
    assert (dc["vendor_id"], dc["customer_id"]) == (vid, None)
    edited = c.put(f"{API}/{dc['id']}", json=body(cust, items=[{"description": "Clamp", "qty": 4}])).json()
    assert [i["description"] for i in edited["items"]] == ["Clamp"] and edited["customer_id"] == cust
    assert c.put(f"{API}/{dc['id']}", json=body(cust, direction="inward")).status_code == 422
    copy = c.post(f"{API}/{dc['id']}/duplicate").json()
    assert copy["dc_no"] == "ETS-DC-002/26-27" and copy["items"][0]["description"] == "Clamp"
    blocked, _ = make_client(role="user", modules=["quotations"])
    assert blocked.get(API).status_code == 403
