from app.services.customer_pos import BUCKET, safe_name
from tests.fakes import make_client


def setup(role="admin", modules=None):
    c, db = make_client(role=role, modules=modules)
    cust = db.table("customers").insert({"company_name": "Siemens"}).execute().data[0]["id"]
    return c, db, cust


def new(c, cust, **extra):
    r = c.post("/api/v1/customer-pos", json={"customer_id": cust, "po_no": " 4500012345 ", "po_date": "2026-11-20",
                                             "project_name": "ICT fixture", "amount": 250000, **extra})
    assert r.status_code == 201, r.text
    return r.json()


def test_create_list_and_duplicate_number():
    c, _, cust = setup()
    cpo = new(c, cust)
    assert (cpo["po_no"], cpo["status"], cpo["files"], cpo["customers"]["company_name"]) == (
        "4500012345", "received", [], "Siemens")
    r = c.post("/api/v1/customer-pos", json={"customer_id": cust, "po_no": "4500012345"})
    assert r.status_code == 409
    assert [x["id"] for x in c.get("/api/v1/customer-pos?search=ict").json()] == [cpo["id"]]
    assert c.get("/api/v1/customer-pos?status=closed").json() == []


def test_upload_any_file_type_and_download_it_back():
    c, db, cust = setup()
    cid = new(c, cust)["id"]
    files = [("files", ("PO 4500012345.pdf", b"%PDF-1.4 data", "application/pdf")),
             ("files", ("items.xlsx", b"PK\x03\x04xlsx", "application/octet-stream")),
             ("files", ("scan.jpeg", b"\xff\xd8jpeg", "image/jpeg")),
             ("files", ("notes.docx", b"PKdocx", "")),
             ("files", ("mail.eml", b"From: a@b", "message/rfc822"))]
    r = c.post(f"/api/v1/customer-pos/{cid}/files", files=files)
    assert r.status_code == 201, r.text
    got = r.json()["files"]
    assert [f["name"] for f in got] == ["PO 4500012345.pdf", "items.xlsx", "scan.jpeg", "notes.docx", "mail.eml"]
    assert got[1]["content_type"].startswith("application/vnd.openxmlformats")  # guessed from the name
    assert len(db.storage.buckets[BUCKET]) == 5

    dl = c.get(f"/api/v1/customer-pos/{cid}/files/{got[0]['id']}")
    assert dl.content == b"%PDF-1.4 data"
    assert dl.headers["content-disposition"] == 'attachment; filename="PO 4500012345.pdf"'
    assert c.get(f"/api/v1/customer-pos/{cid}/files/{got[2]['id']}?inline=true").headers[
        "content-disposition"].startswith("inline")

    assert c.delete(f"/api/v1/customer-pos/{cid}/files/{got[0]['id']}").status_code == 204
    assert len(db.storage.buckets[BUCKET]) == 4
    assert c.get(f"/api/v1/customer-pos/{cid}/files/{got[0]['id']}").status_code == 404


def test_empty_and_oversized_files_rejected(monkeypatch):
    from app.services import customer_pos as svc
    c, _, cust = setup()
    cid = new(c, cust)["id"]
    assert c.post(f"/api/v1/customer-pos/{cid}/files", files=[("files", ("a.pdf", b"", "application/pdf"))]).status_code == 400
    monkeypatch.setattr(svc, "MAX_FILE_BYTES", 10)
    r = c.post(f"/api/v1/customer-pos/{cid}/files", files=[("files", ("big.pdf", b"x" * 11, "application/pdf"))])
    assert r.status_code == 413


def test_delete_removes_files_and_unlinks_vendor_pos():
    c, db, cust = setup()
    cid = new(c, cust)["id"]
    c.post(f"/api/v1/customer-pos/{cid}/files", files=[("files", ("po.pdf", b"x", "application/pdf"))])
    vid = c.post("/api/v1/vendors", json={"name": "SN"}).json()["id"]
    po = c.post("/api/v1/purchase-orders", json={"po_no": "ETS/PO/001/26-27", "po_date": "2026-12-03", "vendor_id": vid,
                                                 "customer_po_id": cid,
                                                 "items": [{"description": "Pin", "qty": 1, "unit_price": 5}]}).json()
    assert c.delete(f"/api/v1/customers/{cust}").status_code == 409  # customer has POs
    assert c.delete(f"/api/v1/customer-pos/{cid}").status_code == 204
    assert db.storage.buckets[BUCKET] == {} and db.tables["customer_po_files"] == []
    after = c.get(f"/api/v1/purchase-orders/{po['id']}").json()
    assert after["customer_po_id"] is None and after["customer_id"] == cust


def test_module_access():
    c, _, _ = setup(role="user", modules=["quotations"])
    assert c.get("/api/v1/customer-pos").status_code == 403
    c, _, _ = setup(role="user", modules=["customer_pos"])
    assert c.get("/api/v1/customer-pos").status_code == 200


def test_unknown_customer_and_safe_names():
    c, _, _ = setup()
    r = c.post("/api/v1/customer-pos", json={"customer_id": "nope", "po_no": "1"})
    assert r.status_code == 422
    assert safe_name("C:\\Users\\me\\PO #12/34 – final.pdf") == "34 _ final.pdf"
    assert safe_name("../../etc/passwd") == "passwd"
    assert safe_name("") == "file"


def test_quantity_is_saved_and_must_not_be_negative():
    c, _, cust = setup()
    cpo = new(c, cust, quantity=12)
    assert cpo["quantity"] == 12
    assert new(c, cust, po_no="4500099999")["quantity"] is None
    r = c.post("/api/v1/customer-pos", json={"customer_id": cust, "po_no": "X1", "quantity": -1})
    assert r.status_code == 422


def test_status_can_be_changed_from_the_list():
    c, _, cust = setup()
    cpo = new(c, cust)
    r = c.patch(f"/api/v1/customer-pos/{cpo['id']}/status", json={"status": "on_hold"})
    assert r.status_code == 200 and r.json()["status"] == "on_hold"
    assert r.json()["po_no"] == "4500012345"
    assert c.patch(f"/api/v1/customer-pos/{cpo['id']}/status", json={"status": "lost"}).status_code == 422
    assert c.patch("/api/v1/customer-pos/nope/status", json={"status": "closed"}).status_code == 404
