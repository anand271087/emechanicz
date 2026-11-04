"""Bill of Materials on quotations, part details on price lines, and the parts list."""
import io
import re

from docx import Document
from openpyxl import Workbook

from app.services.docx_gen import quote_docx
from app.services.pdf import render_quote_html
from scripts.render_sample import COMPANY, DETAILED_COMPANY, detailed_sample_quote, sample_quote
from tests.fakes import make_client

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
BOM = [{"sl_no": 1, "ets_part_no": "ETS-CYL-32", "description": "Pneumatic cylinder 32 mm",
        "material_part_no": "SMC CQ2B32-20D", "qty": 4, "unit_price": 1250, "category": "Pneumatic"},
       {"sl_no": 2, "ets_part_no": "", "description": "Wiring harness", "material_part_no": "",
        "qty": 1, "unit_price": 3000, "category": "Electrical"}]


def setup():
    c, db = make_client()
    cid = c.post("/api/v1/customers", json={"company_name": "Acme Solar Pvt Ltd"}).json()["id"]
    return c, db, cid


def body(cid, **over):
    b = {"ref_no": "ETS/P900/26-27", "customer_id": cid, "quote_date": "2026-11-04",
         "items": [{"sl_no": 1, "description": "Test fixture", "qty": 1, "unit_price": 20000,
                    "ets_part_no": "ETS-FX-100", "material_part_no": "", "category": "Fixture"}],
         "bom": BOM, "show_bom": True}
    return {**b, **over}


# --- saving ---

def test_quote_saves_bom_item_details_and_totals():
    c, _, cid = setup()
    q = c.post("/api/v1/quotes", json=body(cid)).json()
    assert q["show_bom"] is True
    assert [(r["sl_no"], r["total"]) for r in q["bom"]] == [(1, 5000), (2, 3000)]
    assert q["bom_total"] == 8000
    assert q["quote_items"][0]["ets_part_no"] == "ETS-FX-100" and q["quote_items"][0]["category"] == "Fixture"


def test_bom_is_optional_and_blank_rows_dropped():
    c, _, cid = setup()
    q = c.post("/api/v1/quotes", json=body(cid, bom=[{"sl_no": 1, "description": "  "}], show_bom=False)).json()
    assert q["bom"] == [] and q["bom_total"] == 0 and q["show_bom"] is False


def test_bom_row_with_only_some_fields():
    c, _, cid = setup()
    q = c.post("/api/v1/quotes", json=body(cid, bom=[{"sl_no": 1, "ets_part_no": "ETS-9", "qty": 2}])).json()
    assert q["bom"][0]["ets_part_no"] == "ETS-9" and q["bom"][0]["total"] is None and q["bom_total"] == 0


def test_update_replaces_bom_and_duplicate_copies_it():
    c, db, cid = setup()
    qid = c.post("/api/v1/quotes", json=body(cid)).json()["id"]
    q = c.put(f"/api/v1/quotes/{qid}", json=body(cid, bom=BOM[:1])).json()
    assert len(q["bom"]) == 1 and len(db.tables["quote_bom"]) == 1
    dup = c.post(f"/api/v1/quotes/{qid}/duplicate").json()
    assert len(dup["bom"]) == 1 and dup["show_bom"] is True and dup["bom"][0]["ets_part_no"] == "ETS-CYL-32"


def test_negative_bom_price_rejected():
    c, _, cid = setup()
    bad = [{"sl_no": 1, "description": "x", "qty": 1, "unit_price": -5}]
    assert c.post("/api/v1/quotes", json=body(cid, bom=bad)).status_code == 422


# --- parts list ---

def test_saving_remembers_parts_by_ets_part_number_latest_wins():
    c, db, cid = setup()
    c.post("/api/v1/quotes", json=body(cid))
    second = [{**BOM[0], "ets_part_no": "ets-cyl-32 ", "unit_price": 1300}]
    c.post("/api/v1/quotes", json=body(cid, ref_no="ETS/P901/26-27", bom=second))
    parts = db.tables["parts"]
    assert [p["ets_part_no"] for p in parts] == ["ETS-CYL-32"]  # no part number, no entry; case-insensitive
    assert parts[0]["unit_price"] == 1300 and parts[0]["material_part_no"] == "SMC CQ2B32-20D"


def test_part_suggestions_match_number_or_description():
    c, _, cid = setup()
    c.post("/api/v1/quotes", json=body(cid, bom=BOM + [{"sl_no": 3, "ets_part_no": "ETS-PCB-1",
                                                         "description": "Cylinder mount plate"}]))
    by_no = c.get("/api/v1/parts?q=ets-cyl").json()
    assert [p["ets_part_no"] for p in by_no] == ["ETS-CYL-32"]
    assert by_no[0]["description"] == "Pneumatic cylinder 32 mm" and by_no[0]["unit_price"] == 1250
    assert {p["ets_part_no"] for p in c.get("/api/v1/parts?q=cylinder").json()} == {"ETS-CYL-32", "ETS-PCB-1"}


def test_categories_are_suggested_from_everything_used():
    c, _, cid = setup()
    c.post("/api/v1/quotes", json=body(cid))
    assert c.get("/api/v1/parts/categories").json() == ["Electrical", "Fixture", "Pneumatic"]


# --- Excel upload ---

def xlsx(rows):
    wb = Workbook()
    for r in rows:
        wb.active.append(r)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def test_read_bom_from_excel_with_flexible_headings():
    c, _, _ = setup()
    content = xlsx([["Sl No", "ETS Part Number", "Description", "MPN", "Qty", "Unit Price", "Total", "Category"],
                    [1, "ETS-CYL-32", "Cylinder", "SMC CQ2B32", 4, 1250, None, "Pneumatic"],
                    [None, None, None, None, None, None, None, None],
                    [2, None, "Harness", None, 1, "3,000.00", 3000, "Electrical"]])
    r = c.post("/api/v1/bom/read", files={"file": ("bom.xlsx", content, XLSX)})
    assert r.status_code == 200, r.text
    rows = r.json()
    assert [(x["ets_part_no"], x["description"], x["material_part_no"], x["qty"], x["unit_price"], x["category"])
            for x in rows] == [("ETS-CYL-32", "Cylinder", "SMC CQ2B32", 4, 1250, "Pneumatic"),
                               ("", "Harness", "", 1, 3000, "Electrical")]


def test_read_bom_rejects_non_excel():
    c, _, _ = setup()
    r = c.post("/api/v1/bom/read", files={"file": ("bom.pdf", b"%PDF", "application/pdf")})
    assert r.status_code == 400 and "Excel" in r.json()["detail"]


# --- documents ---

def text_of(h):
    h = re.sub(r"<style.*?</style>", " ", h, flags=re.S)
    return " ".join(re.sub(r"<[^>]+>", " ", h).split())


BOM_ROWS = [{**BOM[0], "total": 5000.0}, {**BOM[1], "total": 3000.0}]


def test_item_detail_columns_print_only_when_used():
    plain = text_of(render_quote_html(sample_quote(), COMPANY))
    assert "ETS Part No" not in plain and "Category" not in plain
    q = sample_quote()
    q["quote_items"][0] = {**q["quote_items"][0], "ets_part_no": "ETS-RACK-25", "category": "Mechanical"}
    t = text_of(render_quote_html(q, COMPANY))
    assert "ETS Part No" in t and "ETS-RACK-25" in t and "Mechanical" in t


def test_bom_annexure_only_when_switched_on_and_always_in_rupees():
    q = {**detailed_sample_quote(), "bom": BOM_ROWS, "bom_total": 8000.0, "show_bom": False}
    assert "Bill of Materials" not in text_of(render_quote_html(q, DETAILED_COMPANY))
    t = text_of(render_quote_html({**q, "show_bom": True}, DETAILED_COMPANY))
    assert "Annexure: Bill of Materials" in t and "SMC CQ2B32-20D" in t
    assert "Unit Price (INR)" in t and "8,000.00" in t and "5,000.00" in t
    assert "argin" not in t


def test_standard_quote_prints_bom_annexure_too():
    q = {**sample_quote(), "bom": BOM_ROWS, "bom_total": 8000.0, "show_bom": True}
    assert "Annexure: Bill of Materials" in text_of(render_quote_html(q, COMPANY))


def test_docx_bom_annexure_and_item_columns():
    q = {**detailed_sample_quote(), "bom": BOM_ROWS, "bom_total": 8000.0, "show_bom": True}
    q["quote_items"][0] = {**q["quote_items"][0], "ets_part_no": "ETS-FX-100"}
    doc = Document(io.BytesIO(quote_docx(q, DETAILED_COMPANY)))
    text = "\n".join(p.text for p in doc.paragraphs) + "\n".join(c.text for t in doc.tables for r in t.rows for c in r.cells)
    assert "Annexure: Bill of Materials" in text and "SMC CQ2B32-20D" in text and "8,000.00" in text
    assert "ETS Part No" in text and "ETS-FX-100" in text
    std = Document(io.BytesIO(quote_docx({**sample_quote(), "bom": BOM_ROWS, "bom_total": 8000.0, "show_bom": True}, COMPANY)))
    assert "Annexure: Bill of Materials" in "\n".join(p.text for p in std.paragraphs)
