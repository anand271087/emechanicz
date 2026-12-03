from datetime import date

import pytest

from app.services import purchase_orders as svc
from app.services.po_document import po_file_name, render_po_html
from tests.fakes import make_client


@pytest.fixture
def ctx(monkeypatch):
    monkeypatch.setattr(svc, "today_ist", lambda: date(2026, 12, 3))
    c, db = make_client(role="admin")
    vid = c.post("/api/v1/vendors", json={"name": "SN Engg", "gstin": "29abcde1234f1z5", "email": "sales@sn.test",
                                           "contact_person": "Mr. Rao", "payment_terms": "Net 30"}).json()["id"]
    return c, db, vid


def payload(vid, po_no="ETS/PO/001/26-27", **extra):
    return {"po_no": po_no, "po_date": "2026-12-03", "vendor_id": vid, "gst_percent": 18,
            "delivery_address": "ETS, Bangalore", "terms": ["Net 30", "  "],
            "items": [{"description": "aL lock holder", "hsn": "7616", "qty": 2, "unit_price": 350.5},
                      {"description": "Probe", "part_no": "GKS-100", "qty": 3, "unit_price": 78.335}], **extra}


def create(c, vid, **extra):
    r = c.post("/api/v1/purchase-orders", json=payload(vid, **extra))
    assert r.status_code == 201, r.text
    return r.json()


def test_numbering_restarts_each_financial_year(ctx):
    c, _, vid = ctx
    assert c.get("/api/v1/purchase-orders/next-no").json()["po_no"] == "ETS/PO/001/26-27"
    create(c, vid)
    assert c.get("/api/v1/purchase-orders/next-no").json()["po_no"] == "ETS/PO/002/26-27"
    assert c.get("/api/v1/purchase-orders/next-no?date=2027-04-02").json()["po_no"] == "ETS/PO/001/27-28"


def test_duplicate_number_conflict_suggests_next(ctx):
    c, _, vid = ctx
    create(c, vid)
    r = c.post("/api/v1/purchase-orders", json=payload(vid))
    assert r.status_code == 409
    assert r.json()["detail"]["suggested_po_no"] == "ETS/PO/002/26-27"


def test_totals_gst_and_words(ctx):
    c, _, vid = ctx
    po = create(c, vid)
    # 2 × 350.50 = 701.00; rate 78.335 is stored as printed, 78.34, so 3 × 78.34 = 235.02
    assert [i["total"] for i in po["items"]] == [701.0, 235.02]
    assert po["items"][1]["unit_price"] == 78.34
    assert (po["subtotal"], po["gst_amount"], po["grand_total"]) == (936.02, 168.48, 1104.5)
    assert po["amount_in_words"] == "One Thousand One Hundred Five Only"  # rupees in words are rounded, as on quotations
    assert po["items"][0]["description"] == "AL lock holder"
    assert po["terms"] == ["Net 30"]
    assert (po["status"], po["display_status"], po["vendors"]["name"]) == ("draft", "draft", "SN Engg")


def test_validation(ctx):
    c, _, vid = ctx
    assert c.post("/api/v1/purchase-orders", json=payload(vid, items=[])).status_code == 422
    bad = payload(vid)
    bad["items"][0]["qty"] = 0
    assert c.post("/api/v1/purchase-orders", json=bad).status_code == 422
    assert c.post("/api/v1/purchase-orders", json=payload("nope")).status_code == 422
    assert c.post("/api/v1/purchase-orders", json=payload(vid, quote_id="nope")).status_code == 422


def test_workflow_approve_send_cancel(ctx):
    c, _, vid = ctx
    po = create(c, vid)
    pid = po["id"]
    assert c.post(f"/api/v1/purchase-orders/{pid}/mark-sent").status_code == 409  # not approved yet
    assert c.post(f"/api/v1/purchase-orders/{pid}/approve").json()["status"] == "approved"
    assert c.post(f"/api/v1/purchase-orders/{pid}/approve").status_code == 409
    sent = c.post(f"/api/v1/purchase-orders/{pid}/mark-sent").json()
    assert sent["status"] == "sent" and sent["sent_at"]
    assert c.put(f"/api/v1/purchase-orders/{pid}", json=payload(vid)).status_code == 409  # sent is locked
    assert c.delete(f"/api/v1/purchase-orders/{pid}").status_code == 409
    assert c.post(f"/api/v1/purchase-orders/{pid}/cancel").json()["display_status"] == "cancelled"


def test_editing_approved_po_returns_it_to_draft(ctx):
    c, _, vid = ctx
    pid = create(c, vid)["id"]
    c.post(f"/api/v1/purchase-orders/{pid}/approve")
    r = c.put(f"/api/v1/purchase-orders/{pid}", json=payload(vid, gst_percent=0))
    assert r.status_code == 200
    assert (r.json()["status"], r.json()["approved_at"], r.json()["grand_total"]) == ("draft", None, 936.02)


def test_only_admins_approve_and_cancel():
    c, db = make_client(modules=["purchase_orders"])
    vid = c.post("/api/v1/vendors", json={"name": "V"}).json()["id"]
    pid = create(c, vid)["id"]
    assert c.post(f"/api/v1/purchase-orders/{pid}/approve").status_code == 403
    assert c.post(f"/api/v1/purchase-orders/{pid}/cancel").status_code == 403


def test_module_access_required():
    c, _ = make_client(modules=["quotations"])
    assert c.get("/api/v1/purchase-orders").status_code == 403
    assert c.get("/api/v1/vendors").status_code == 403


def test_receipts_partial_then_full(ctx):
    c, _, vid = ctx
    po = create(c, vid)
    pid, (a, b) = po["id"], [i["id"] for i in po["items"]]
    rec = {"received_on": "2026-12-05", "lines": [{"item_id": a, "qty": 1}]}
    assert c.post(f"/api/v1/purchase-orders/{pid}/receipts", json=rec).status_code == 409  # draft
    c.post(f"/api/v1/purchase-orders/{pid}/approve")
    po = c.post(f"/api/v1/purchase-orders/{pid}/receipts", json=rec).json()
    assert po["display_status"] == "partly_received" and po["items"][0]["received_qty"] == 1
    too_many = {"received_on": "2026-12-06", "lines": [{"item_id": a, "qty": 2}]}
    r = c.post(f"/api/v1/purchase-orders/{pid}/receipts", json=too_many)
    assert r.status_code == 422 and "only 1 Nos still to receive" in r.json()["detail"]
    po = c.post(f"/api/v1/purchase-orders/{pid}/receipts", json={
        "received_on": "2026-12-06", "note": "DC 45", "lines": [{"item_id": a, "qty": 1}, {"item_id": b, "qty": 3}]}).json()
    assert po["display_status"] == "received" and po["receipt_status"] == "full"
    assert po["receipts"][-1]["item"] == "2. Probe"
    # lines can't change once goods arrived
    assert c.put(f"/api/v1/purchase-orders/{pid}", json=payload(vid)).status_code == 409
    po = c.delete(f"/api/v1/purchase-orders/{pid}/receipts/{po['receipts'][0]['id']}").json()
    assert po["display_status"] == "partly_received"


def test_payments_and_balance(ctx):
    c, _, vid = ctx
    pid = create(c, vid)["id"]
    c.post(f"/api/v1/purchase-orders/{pid}/approve")
    po = c.post(f"/api/v1/purchase-orders/{pid}/payments",
                json={"paid_on": "2026-12-04", "amount": 500, "mode": "NEFT", "reference": "UTR1"}).json()
    assert (po["paid_total"], po["balance"], po["payment_status"]) == (500, 604.5, "partial")
    r = c.post(f"/api/v1/purchase-orders/{pid}/payments", json={"paid_on": "2026-12-05", "amount": 700})
    assert r.status_code == 422
    po = c.post(f"/api/v1/purchase-orders/{pid}/payments", json={"paid_on": "2026-12-05", "amount": 604.5}).json()
    assert po["payment_status"] == "paid" and po["balance"] == 0
    po = c.delete(f"/api/v1/purchase-orders/{pid}/payments/{po['payments'][0]['id']}").json()
    assert po["paid_total"] == 604.5


def test_list_search_status_and_quote_link(ctx):
    c, _, vid = ctx
    cid = c.post("/api/v1/customers", json={"company_name": "Acme"}).json()["id"]
    qid = c.post("/api/v1/quotes", json={"ref_no": "ETS/P500/26-27", "customer_id": cid, "quote_date": "2026-12-01",
                                         "items": []}).json()["id"]
    linked = create(c, vid, quote_id=qid)
    create(c, vid, po_no="ETS/PO/002/26-27")
    assert [p["id"] for p in c.get(f"/api/v1/purchase-orders?quote_id={qid}").json()] == [linked["id"]]
    assert linked["quotes"]["ref_no"] == "ETS/P500/26-27"
    assert len(c.get("/api/v1/purchase-orders?search=probe").json()) == 2
    assert len(c.get("/api/v1/purchase-orders?search=sn engg").json()) == 2
    c.post(f"/api/v1/purchase-orders/{linked['id']}/approve")
    assert len(c.get("/api/v1/purchase-orders?status=approved").json()) == 1
    # deleting the quotation keeps the PO, unlinked
    c.delete(f"/api/v1/quotes/{qid}")
    assert c.get(f"/api/v1/purchase-orders/{linked['id']}").json()["quote_id"] is None


def test_duplicate_makes_new_draft(ctx):
    c, _, vid = ctx
    src = create(c, vid)
    c.post(f"/api/v1/purchase-orders/{src['id']}/approve")
    copy = c.post(f"/api/v1/purchase-orders/{src['id']}/duplicate").json()
    assert (copy["po_no"], copy["status"], copy["grand_total"]) == ("ETS/PO/002/26-27", "draft", 1104.5)


def test_delete_draft(ctx):
    c, db, vid = ctx
    pid = create(c, vid)["id"]
    assert c.delete(f"/api/v1/purchase-orders/{pid}").status_code == 204
    assert db.tables["po_items"] == []


def test_vendors_crud_and_duplicates(ctx):
    c, _, vid = ctx
    assert c.get("/api/v1/vendors").json()[0]["gstin"] == "29ABCDE1234F1Z5"
    assert c.post("/api/v1/vendors", json={"name": " sn  ENGG "}).status_code == 409
    assert c.post("/api/v1/vendors", json={"name": " "}).status_code == 422
    other = c.post("/api/v1/vendors", json={"name": "Ingun"}).json()
    assert c.put(f"/api/v1/vendors/{other['id']}", json={"name": "SN Engg"}).status_code == 409
    assert c.put(f"/api/v1/vendors/{other['id']}", json={"name": "Ingun India"}).json()["name"] == "Ingun India"
    create(c, vid)
    assert c.delete(f"/api/v1/vendors/{vid}").status_code == 409
    assert c.delete(f"/api/v1/vendors/{other['id']}").status_code == 204


def test_po_settings_are_editable(ctx):
    c, _, _ = ctx
    r = c.put("/api/v1/settings/po_defaults", json={"value": {"gst_percent": 12, "delivery_address": "X", "terms": []}})
    assert r.status_code == 200
    assert c.put("/api/v1/settings/po_seq", json={"value": {"prefix": "", "fy": "26-27", "seq": 1}}).status_code == 422


def test_document_html_watermark_and_name(ctx):
    c, db, vid = ctx
    po = create(c, vid)
    company = db.tables["app_settings"][0]["value"]
    html = render_po_html(svc.fetch_po(db, po["id"]), company)
    assert "Purchase Order" in html and "ETS/PO/001/26-27" in html and "SN Engg" in html
    assert ">DRAFT<" in html and "HSN/SAC" in html and "Part No: GKS-100" in html
    assert "1,104.50" in html and "CGST@9%" in html and "SGST@9%" in html and "(A+B+C)" in html
    assert "ONE THOUSAND ONE HUNDRED FIVE ONLY" in html and "State Code : 29" in html
    c.post(f"/api/v1/purchase-orders/{po['id']}/approve")
    assert ">DRAFT<" not in render_po_html(svc.fetch_po(db, po["id"]), company)
    assert po_file_name(po) == "PO-ETS-PO-001-26-27-SN Engg.pdf"
    preview = c.get(f"/api/v1/purchase-orders/{po['id']}/html")
    assert preview.status_code == 200 and "/static/logo.png" in preview.text


def test_email_only_after_approval(ctx, monkeypatch):
    c, _, vid = ctx
    pid = create(c, vid)["id"]
    draft = c.get(f"/api/v1/purchase-orders/{pid}/email-draft").json()
    assert draft["to"] == ["sales@sn.test"] and "Mr. Rao" in draft["body"]
    mail = {"to": ["sales@sn.test"], "subject": "PO", "body": "Hi"}
    assert c.post(f"/api/v1/purchase-orders/{pid}/send-email", json=mail).status_code == 409
    c.post(f"/api/v1/purchase-orders/{pid}/approve")
    sent = []
    import app.routers.purchase_orders as router
    monkeypatch.setattr(router, "po_pdf", lambda po, company: b"%PDF")
    monkeypatch.setattr(router, "send_mail", lambda *a: sent.append(a))
    assert c.post(f"/api/v1/purchase-orders/{pid}/send-email", json=mail).json() == {"sent": True}
    assert sent[0][4][0][0] == "PO-ETS-PO-001-26-27-SN Engg.pdf"
    assert c.get(f"/api/v1/purchase-orders/{pid}").json()["status"] == "sent"


def test_quote_options_for_linking_without_quotations_module():
    admin, db = make_client(role="admin")
    cid = admin.post("/api/v1/customers", json={"company_name": "Acme"}).json()["id"]
    admin.post("/api/v1/quotes", json={"ref_no": "ETS/P501/26-27", "customer_id": cid, "quote_date": "2026-12-01"})
    from app import deps
    from app.main import app
    app.dependency_overrides[deps.get_current_user] = lambda: deps.CurrentUser(id="u2", modules=["purchase_orders"])
    assert admin.get("/api/v1/quotes").status_code == 403
    assert admin.get("/api/v1/purchase-orders/quote-options").json()[0] == {
        "id": db.tables["quotes"][0]["id"], "ref_no": "ETS/P501/26-27", "customer": "Acme"}


# ---- customer, project and customer PO on our POs ---------------------------------------------

def _customer(db, name="Siemens"):
    return db.table("customers").insert({"company_name": name}).execute().data[0]["id"]


def _customer_po(c, cust, po_no="4500012345", project="ICT fixture"):
    r = c.post("/api/v1/customer-pos", json={"customer_id": cust, "po_no": po_no, "project_name": project})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def test_igst_is_one_amount_and_cgst_sgst_halves_are_rounded_each(ctx):
    c, _, vid = ctx
    one = [{"description": "X", "qty": 1, "unit_price": 100.03}]
    split = create(c, vid, items=one)
    assert (split["gst_amount"], split["grand_total"]) == (18.0, 118.03)  # 9.0027 → 9.00, twice
    assert [t["label"] for t in split["tax_lines"]] == ["CGST", "SGST"]
    igst = create(c, vid, po_no="ETS/PO/002/26-27", items=one, tax_split="igst")
    assert (igst["gst_amount"], igst["grand_total"]) == (18.01, 118.04)
    assert igst["tax_lines"] == [{"label": "IGST", "percent": 18.0, "amount": 18.01}]


def test_customer_po_fills_customer_and_project(ctx):
    c, db, vid = ctx
    cust = _customer(db)
    cpo = _customer_po(c, cust)
    po = create(c, vid, customer_po_id=cpo, payment_terms=" 30days ")
    assert (po["customer_id"], po["project_name"], po["payment_terms"]) == (cust, "ICT fixture", "30days")
    assert po["customers"]["company_name"] == "Siemens" and po["customer_pos"]["po_no"] == "4500012345"
    other = _customer(db, "Bosch")
    r = c.post("/api/v1/purchase-orders", json=payload(vid, po_no="ETS/PO/002/26-27", customer_id=other,
                                                         customer_po_id=cpo))
    assert r.status_code == 422 and "different customer" in r.json()["detail"]


def test_list_filters_and_summary_per_customer(ctx):
    c, db, vid = ctx
    cust = _customer(db)
    cpo = _customer_po(c, cust)
    a = create(c, vid, customer_po_id=cpo)                                      # 936.02
    create(c, vid, po_no="ETS/PO/002/26-27", customer_id=cust, project_name="Spares",
           items=[{"description": "Pin", "qty": 10, "unit_price": 5}])          # 50.00
    gone = create(c, vid, po_no="ETS/PO/003/26-27", customer_id=cust)
    c.post(f"/api/v1/purchase-orders/{gone['id']}/cancel")
    create(c, vid, po_no="ETS/PO/004/26-27")                                    # own use
    assert [p["id"] for p in c.get(f"/api/v1/purchase-orders?customer_po_id={cpo}").json()] == [a["id"]]
    assert len(c.get(f"/api/v1/purchase-orders?customer_id={cust}&project=spares").json()) == 1
    assert len(c.get("/api/v1/purchase-orders?search=siemens").json()) == 3

    summary = c.get("/api/v1/purchase-orders/summary").json()
    assert [s["customer"] for s in summary] == ["Siemens", "Not assigned"]
    siemens = summary[0]
    assert (siemens["po_count"], siemens["subtotal"]) == (2, 986.02)  # the cancelled PO is left out
    assert [(g["customer_po_no"], g["project"], g["subtotal"]) for g in siemens["groups"]] == [
        ("4500012345", "ICT fixture", 936.02), ("", "Spares", 50.0)]
    assert c.get(f"/api/v1/customer-pos/{cpo}").json()["purchase_subtotal"] == 936.02


def test_document_prints_billing_box_and_payment_terms(ctx):
    c, db, vid = ctx
    po = create(c, vid, payment_terms="30days", notes="Install onsite", tax_split="igst")
    company = {**db.tables["app_settings"][0]["value"],
               "po_defaults": {"billing_address": "ETS Billing\nBangalore", "tin_line": "TIN No. 123",
                               "billing_contact": "Email: buy@x.test"}}
    html = render_po_html(svc.fetch_po(db, po["id"]), company)
    assert "BILLING ADDRESS" in html and "ETS Billing<br>Bangalore" in html and "TIN No. 123" in html
    assert "Payment Terms: 30days" in html and "IGST@18%" in html and "(A+B)" in html
    assert "Install onsite" in html and "Kind Attn: Mr. Rao" in html
    assert "Deliver To</div>ETS, Bangalore" in html and "Location</td><td>: Bangalore" in html


def test_typed_customer_po_no_links_to_saved_one(ctx):
    c, db, vid = ctx
    cust = _customer(db)
    cpo = _customer_po(c, cust, po_no="4500012345")
    linked = create(c, vid, customer_id=cust, customer_po_no=" 4500012345 ", project_name="ICT")
    assert (linked["customer_po_id"], linked["customer_po_no"], linked["location"]) == (cpo, "4500012345", "Bangalore")
    typed = create(c, vid, po_no="ETS/PO/002/26-27", customer_id=cust, customer_po_no="PO-NEW-9", location="Chennai")
    assert (typed["customer_po_id"], typed["customer_po_no"], typed["location"]) == (None, "PO-NEW-9", "Chennai")
    groups = c.get("/api/v1/purchase-orders/summary").json()[0]["groups"]
    assert sorted(g["customer_po_no"] for g in groups) == ["4500012345", "PO-NEW-9"]
    assert len(c.get("/api/v1/purchase-orders?customer_po_no=po-new-9").json()) == 1


def test_preview_renders_without_saving(ctx):
    c, db, vid = ctx
    r = c.post("/api/v1/purchase-orders/preview?format=html", json=payload(vid, reference="Q-77 dt 01-12-2026"))
    assert r.status_code == 200
    assert ">DRAFT<" in r.text and "1,104.50" in r.text and "Vendor Quote Ref</td><td>: Q-77 dt 01-12-2026" in r.text
    assert db.tables["purchase_orders"] == [] and db.tables["po_items"] == []
    assert c.post("/api/v1/purchase-orders/preview?format=html", json=payload("nope")).status_code == 422


def test_vendor_quote_files_upload_download_and_go_with_the_po(ctx):
    c, db, vid = ctx
    pid = create(c, vid)["id"]
    r = c.post(f"/api/v1/purchase-orders/{pid}/files",
               files=[("files", ("Vendor quote Q-77.pdf", b"%PDF quote", "application/pdf")),
                      ("files", ("rates.xlsx", b"PKxlsx", ""))])
    assert r.status_code == 201
    files = r.json()["files"]
    assert [f["name"] for f in files] == ["Vendor quote Q-77.pdf", "rates.xlsx"]
    dl = c.get(f"/api/v1/purchase-orders/{pid}/files/{files[0]['id']}")
    assert dl.content == b"%PDF quote" and 'filename="Vendor quote Q-77.pdf"' in dl.headers["content-disposition"]
    assert c.delete(f"/api/v1/purchase-orders/{pid}/files/{files[1]['id']}").status_code == 204
    assert len(db.storage.buckets["po-files"]) == 1
    assert c.delete(f"/api/v1/purchase-orders/{pid}").status_code == 204
    assert db.storage.buckets["po-files"] == {} and db.tables["po_files"] == []


def test_goods_received_entry_with_dc_files(ctx):
    c, db, vid = ctx
    po = create(c, vid)
    pid, (a, b) = po["id"], [i["id"] for i in po["items"]]
    c.post(f"/api/v1/purchase-orders/{pid}/approve")
    res = c.post(f"/api/v1/purchase-orders/{pid}/receipts", json={
        "received_on": "2026-12-05", "dc_no": " DC-77 ", "dc_date": "2026-12-04",
        "lines": [{"item_id": a, "qty": 2}, {"item_id": b, "qty": 1}]}).json()
    gid = res["grn_id"]
    assert [(g["dc_no"], g["dc_date"], len(g["lines"])) for g in res["grns"]] == [("DC-77", "2026-12-04", 2)]
    dup = c.post(f"/api/v1/purchase-orders/{pid}/receipts", json={
        "received_on": "2026-12-05", "lines": [{"item_id": b, "qty": 1}, {"item_id": b, "qty": 1}]})
    assert dup.status_code == 422

    up = c.post(f"/api/v1/purchase-orders/{pid}/receipt-entries/{gid}/files",
                files=[("files", ("DC 77.pdf", b"%PDF-dc", "application/pdf"))])
    assert up.status_code == 201
    po = up.json()
    assert po["files"] == []  # the DC sits with its entry, not with the vendor quote files
    f = po["grns"][0]["files"][0]
    assert f["name"] == "DC 77.pdf"
    assert c.get(f"/api/v1/purchase-orders/{pid}/files/{f['id']}").content == b"%PDF-dc"
    assert c.post(f"/api/v1/purchase-orders/{pid}/receipt-entries/nope/files",
                  files=[("files", ("x.pdf", b"x", "application/pdf"))]).status_code == 404

    po = c.delete(f"/api/v1/purchase-orders/{pid}/receipt-entries/{gid}").json()
    assert po["grns"] == [] and po["receipts"] == [] and po["display_status"] == "approved"
    assert db.tables["po_files"] == [] and db.storage.buckets["po-files"] == {}
