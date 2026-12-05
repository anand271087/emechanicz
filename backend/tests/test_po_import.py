import io

from openpyxl import Workbook

from app.services.po_reader import match_vendor, read_po
from tests.fakes import make_client


def boxed_po(po_no="ETS-PO-22-26-27", supplier="Acme Tools Pvt. Ltd.", tax=("CGST@9%", "SGST@9%")) -> bytes:
    """An Excel PO laid out like the company's boxed PO."""
    wb = Workbook()
    ws = wb.active
    rows = [
        ["Purchase Order"],
        ["", "Emechanicz Test Solutions Pvt Ltd", "", f"PO NO. {po_no}"],
        ["", "#404, Kuvempu Nagar", "", "22-10-2026"],
        ["", "", "", "TIN No. 29221241297 dt. 16/08/2018"],
        ["Supplier", "", "", "GST No. 29AADCE7362F1ZI"],
        ["", "", "", "BILLING ADDRESS"],
        [supplier, "", "", "Emechanicz Test Solutions Pvt Ltd"],
        ["#33, 15th Cross, Jayanagar"],
        ["Bangalore 560011"],
        ["GSTIN/UIN : 29AAACA0485A1ZH"],
        ["State Name : Karnataka, Code : 29"],
        ["Kind Attn: Mr. Rao"],
        ["Item No.", "Description of Goods", "HSN/SAC", "Qty", "Unit Price (INR)", "Amount (INR)"],
        [1, "Probe holder", "7616", 2, 350.5, 701],
        ["", "anodised", "", "", "", ""],
        [2, "Probe GKS-100", "", 3, 78.34, 235.02],
        ["Note", "Deliver to Bangalore office"],
        ["", "", "", "Total", "(A)", 936.02],
        ["", "", "", tax[0], "(B)", 84.24],
        ["", "", "", tax[1] if len(tax) > 1 else "", "(C)", 84.24 if len(tax) > 1 else ""],
        ["", "", "", "Grand Total", "(A+B+C)", 1104.5],
        ["", "Payment Terms: 30days"],
    ]
    for r in rows:
        ws.append(r)
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def test_reads_boxed_excel_po():
    d = read_po("old.xlsx", boxed_po())
    assert d["po_no"] == "ETS-PO-22-26-27"
    assert d["po_date"] == "2026-10-22"
    assert d["vendor"] == {"name": "Acme Tools Pvt. Ltd.", "address": "#33, 15th Cross, Jayanagar\nBangalore 560011",
                           "gstin": "29AAACA0485A1ZH", "state": "Karnataka"}
    assert [(i["description"], i["hsn"], i["qty"], i["unit_price"]) for i in d["items"]] == [
        ("Probe holder\nanodised", "7616", 2, 350.5), ("Probe GKS-100", "", 3, 78.34)]
    assert d["notes"] == "Deliver to Bangalore office"
    assert (d["gst_percent"], d["tax_split"], d["payment_terms"]) == (18, "cgst_sgst", "30days")
    assert d["subtotal"] == 936.02 and d["printed_grand_total"] == 1104.5
    assert d["warnings"] == []


def test_reads_igst_and_flags_missing_parts():
    d = read_po("old.xlsx", boxed_po(tax=("IGST@18%",)))
    assert (d["gst_percent"], d["tax_split"]) == (18, "igst")
    assert "Upload a PDF" in _error(lambda: read_po("x.txt", b"hi"))


def _error(fn):
    try:
        fn()
    except ValueError as e:
        return str(e)
    return ""


def test_vendor_matching_by_gstin_then_name():
    vendors = [{"id": "a", "name": "Acme Tools Pvt Ltd", "gstin": ""},
               {"id": "b", "name": "Other", "gstin": "29AAACA0485A1ZH"}]
    assert match_vendor(vendors, {"name": "Acme", "gstin": "29AAACA0485A1ZH"}) == "b"
    assert match_vendor(vendors, {"name": "ACME TOOLS PVT. LTD.", "gstin": ""}) == "a"
    assert match_vendor(vendors, {"name": "Zeta", "gstin": ""}) is None


def _draft_body(read: dict, **extra):
    d = read["draft"]
    return {"po_no": d["po_no"], "po_date": d["po_date"], "gst_percent": d["gst_percent"],
            "tax_split": d["tax_split"], "payment_terms": d["payment_terms"], "notes": d["notes"],
            "items": [{k: i[k] for k in ("description", "hsn", "unit", "qty", "unit_price")} for i in d["items"]],
            **extra}


def test_read_save_as_sent_with_new_vendor_and_file():
    c, db = make_client(role="admin")
    r = c.post("/api/v1/purchase-orders/import/read",
               files=[("files", ("a.xlsx", boxed_po(), "application/octet-stream")),
                      ("files", ("b.txt", b"nope", "text/plain"))])
    assert r.status_code == 200, r.text
    a, b = r.json()
    assert a["vendor_id"] is None and not a["already_imported"] and a["draft"]["payment_terms"] == "30 days"
    assert b["draft"] is None and "Upload a PDF" in b["error"]

    v = a["draft"]["vendor"]
    r = c.post("/api/v1/purchase-orders/import/save", json=_draft_body(a, new_vendor=v))
    assert r.status_code == 201, r.text
    po = r.json()
    assert po["status"] == "sent" and po["sent_at"] and po["created_at"].startswith("2026-10-22")
    assert po["vendors"]["gstin"] == "29AAACA0485A1ZH" and po["grand_total"] == 1104.5
    assert c.post(f"/api/v1/purchase-orders/{po['id']}/files",
                  files=[("files", ("a.xlsx", b"x", "application/octet-stream"))]).status_code == 201

    # Read again: now the vendor is known and the PO is flagged as already in.
    again = c.post("/api/v1/purchase-orders/import/read",
                   files=[("files", ("a.xlsx", boxed_po(), "application/octet-stream"))]).json()[0]
    assert again["already_imported"] and again["vendor_id"] == po["vendor_id"]
    assert c.post("/api/v1/purchase-orders/import/save",
                  json=_draft_body(again, vendor_id=po["vendor_id"])).status_code == 409
    # A second PO for the same new vendor reuses the saved one instead of adding a duplicate.
    r = c.post("/api/v1/purchase-orders/import/save", json=_draft_body(again, po_no="OLD-2", new_vendor=v))
    assert r.json()["vendor_id"] == po["vendor_id"]
    assert len(db.tables["vendors"]) == 1


def test_only_admins_import_and_vendor_required():
    c, _ = make_client(role="user", modules=["purchase_orders"])
    read = c.post("/api/v1/purchase-orders/import/read",
                  files=[("files", ("a.xlsx", boxed_po(), "application/octet-stream"))]).json()[0]
    assert c.post("/api/v1/purchase-orders/import/save",
                  json=_draft_body(read, new_vendor=read["draft"]["vendor"])).status_code == 403
    c, _ = make_client(role="admin")
    assert c.post("/api/v1/purchase-orders/import/save", json=_draft_body(read)).status_code == 422
