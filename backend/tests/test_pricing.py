import io

from openpyxl import Workbook, load_workbook

from app.schemas.pricing import PricingSheet
from app.services.pricing import summary
from app.services.pricing_excel import read_xlsx, write_xlsx
from tests.fakes import make_client


def setup(items=None, currency="INR"):
    c, db = make_client()
    cid = c.post("/api/v1/customers", json={"company_name": "Acme"}).json()["id"]
    q = c.post("/api/v1/quotes", json={
        "ref_no": "ETS/P400/26-27", "customer_id": cid, "quote_date": "2026-12-01", "currency": currency,
        "items": items if items is not None else [
            {"sl_no": 1, "description": "Pneumatic fixture", "qty": 2, "unit_price": 100},
            {"sl_no": 2, "description": "Installation", "qty": 1, "unit_price": 5000}]}).json()
    return c, db, q


SHEET = {
    "header": {"project_name": "E SUB", "fixture_type": "Pneumatic Fixture", "module_no": "MT1", "qty": 2},
    "rows": [
        {"kind": "section", "particulars": "1: Mechanical Parts"},
        {"kind": "section", "particulars": "A.Aluminium parts"},
        {"particulars": "Lock holder", "material": "AL", "vendor": "SN Engg", "qty": 2, "unit_price": 350},
        {"particulars": "Probe", "part_no": "GKS-100", "vendor": "Ingun", "qty": 3, "unit_price": 78.335},
        {"particulars": "Connector block", "vendor": "ECT", "qty": 1},
        {"particulars": ""},
    ],
    "extras": [{"label": "Labour / assembly", "amount": 1000}, {"label": "Design", "amount": None}],
    "margin_percent": 20,
    "target_sl_no": 1,
}


def test_summary_material_extras_margin_and_selling_price():
    s = summary(PricingSheet(**SHEET))
    # 2×350 + round(3×78.335 = 235.005 → 235.01); the unpriced row adds nothing
    assert s["material_total"] == 935.01
    assert s["extras_total"] == 1000
    assert s["cost_per_unit"] == 1935.01
    assert s["margin_amount"] == 387.0  # 20% of 1935.01 = 387.002
    assert s["selling_price"] == 2322.01
    assert s["total_for_qty"] == 4644.02


def test_new_quote_gets_default_sheet_targeting_first_priced_line():
    c, _, q = setup(items=[{"sl_no": 1, "description": "Heading"},
                           {"sl_no": 2, "description": "Fixture", "qty": 1, "unit_price": 10}])
    r = c.get(f"/api/v1/quotes/{q['id']}/pricing").json()
    assert r["saved"] is False
    assert r["sheet"]["target_sl_no"] == 2
    assert [e["label"] for e in r["sheet"]["extras"]] == ["Labour / assembly", "Design", "Overheads & transport"]


def test_save_drops_blank_rows_and_keeps_sheet():
    c, _, q = setup()
    r = c.put(f"/api/v1/quotes/{q['id']}/pricing", json=SHEET)
    assert r.status_code == 200
    body = r.json()
    assert body["saved"] is True
    assert len(body["sheet"]["rows"]) == 5
    assert c.get(f"/api/v1/quotes/{q['id']}/pricing").json()["sheet"]["header"]["module_no"] == "MT1"
    # saving alone never changes the quotation
    assert c.get(f"/api/v1/quotes/{q['id']}").json()["subtotal"] == 5200


def test_apply_price_updates_line_and_quote_totals():
    c, _, q = setup()
    r = c.put(f"/api/v1/quotes/{q['id']}/pricing", json={**SHEET, "apply_price": True})
    assert r.status_code == 200
    quote = c.get(f"/api/v1/quotes/{q['id']}").json()
    line = quote["quote_items"][0]
    assert (line["unit_price"], line["total"]) == (2322.01, 4644.02)
    assert quote["subtotal"] == 4644.02 + 5000
    assert quote["amount_in_words"].startswith("Nine Thousand Six Hundred Forty Four")
    assert r.json()["quote_subtotal"] == 9644.02


def test_apply_price_to_usd_quote_needs_rate_and_converts():
    c, _, q = setup(currency="USD")
    r = c.put(f"/api/v1/quotes/{q['id']}/pricing", json={**SHEET, "apply_price": True})
    assert r.status_code == 422
    assert "dollar rate" in r.json()["detail"]
    r = c.put(f"/api/v1/quotes/{q['id']}/pricing", json={**SHEET, "usd_rate": 85, "apply_price": True})
    assert r.status_code == 200
    assert c.get(f"/api/v1/quotes/{q['id']}").json()["quote_items"][0]["unit_price"] == 27.32  # 2322.01 / 85


def test_apply_price_rejects_unknown_or_unpriced_line():
    c, _, q = setup(items=[{"sl_no": 1, "description": "Heading"},
                           {"sl_no": 2, "description": "Fixture", "qty": 1, "unit_price": 10}])
    assert c.put(f"/api/v1/quotes/{q['id']}/pricing", json={**SHEET, "target_sl_no": 9}).status_code == 422
    r = c.put(f"/api/v1/quotes/{q['id']}/pricing", json={**SHEET, "target_sl_no": 1, "apply_price": True})
    assert r.status_code == 422
    assert "Pick a priced line" in r.json()["detail"]


def test_duplicate_copies_cost_sheet():
    c, db, q = setup()
    c.put(f"/api/v1/quotes/{q['id']}/pricing", json=SHEET)
    copy = c.post(f"/api/v1/quotes/{q['id']}/duplicate").json()
    assert c.get(f"/api/v1/quotes/{copy['id']}/pricing").json()["sheet"]["header"]["module_no"] == "MT1"


def test_deleting_quote_removes_its_sheet():
    c, db, q = setup()
    c.put(f"/api/v1/quotes/{q['id']}/pricing", json=SHEET)
    c.delete(f"/api/v1/quotes/{q['id']}")
    assert db.tables["quote_pricing"] == []


def test_pricing_needs_quotations_module():
    c, _ = make_client(modules=["inventory"])
    assert c.get("/api/v1/pricing-templates").status_code == 403


def test_excel_round_trip_keeps_everything():
    sheet = PricingSheet(**{**SHEET, "rows": SHEET["rows"][:5], "target_sl_no": None})
    assert read_xlsx(write_xlsx(sheet)) == sheet


def test_excel_export_has_live_formulas():
    ws = load_workbook(io.BytesIO(write_xlsx(PricingSheet(**SHEET)))).active
    assert ws["B5"].value == "Particulars"
    assert ws["H8"].value == "=G8*F8"
    assert ws["H12"].value == "=SUM(H6:H11)"
    labels = {ws[f"B{r}"].value: r for r in range(12, ws.max_row + 1)}
    sell = labels["Selling price per fixture"]
    assert ws[f"H{sell}"].value.startswith("=H")


def test_reads_original_style_sheet_with_labels_in_cells():
    wb = Workbook()
    ws = wb.active
    ws["B1"], ws["C1"], ws["E1"] = "Project Name: E SUB Fixture", "Fixture Type", "Penumatic Fixture"
    ws["B2"], ws["C2"], ws["D2"], ws["G2"] = "Prepared By:Ganesh", "Module No", "MT851-00017", "Checked By:"
    ws["B3"], ws["C3"], ws["E3"], ws["G3"], ws["H3"] = "Disused BY:", "Contact ", "Project Owner ", "QTY", 3
    for i, name in enumerate(["Particulars", "Material", "Part No", "Vendor", "Qty", "Unit Price",
                              "Total Price", "Received", "Comments "]):
        ws.cell(row=5, column=2 + i, value=name)
    ws["B6"] = "1: Mechanical Parts"
    ws["B7"] = "A.Aluminium machning parts"
    ws["B8"], ws["C8"], ws["E8"], ws["F8"], ws["G8"], ws["H8"] = "Lock Holder", "AL", "SN Engg", 1, 350, "=G8*F8"
    ws["B9"], ws["E9"], ws["F9"], ws["J9"] = "Coax block", "ECT", 1, "540X575X12mm"
    ws["G10"], ws["H10"] = "Total", "=SUM(H8:H9)"
    buf = io.BytesIO()
    wb.save(buf)
    s = read_xlsx(buf.getvalue())
    assert s.header.model_dump() == {"project_name": "E SUB Fixture", "fixture_type": "Penumatic Fixture",
                                     "module_no": "MT851-00017", "prepared_by": "Ganesh", "checked_by": "",
                                     "issued_by": "", "contact": "", "project_owner": "", "qty": 3}
    assert [(r.kind, r.particulars) for r in s.rows] == [
        ("section", "1: Mechanical Parts"), ("section", "A.Aluminium machning parts"),
        ("part", "Lock Holder"), ("part", "Coax block")]
    assert s.rows[3].comments == "540X575X12mm" and s.rows[3].unit_price is None
    assert len(s.extras) == 3  # default extras: the original sheet has none


def test_upload_rejects_non_excel():
    c, _, _ = setup()
    r = c.post("/api/v1/pricing/read", files={"file": ("x.xlsx", b"not a zip", "application/octet-stream")})
    assert r.status_code == 400


def test_upload_returns_sheet_for_review():
    c, _, _ = setup()
    data = write_xlsx(PricingSheet(**SHEET))
    r = c.post("/api/v1/pricing/read", files={"file": ("cost.xlsx", data, "application/octet-stream")})
    assert r.status_code == 200
    assert r.json()["summary"]["material_total"] == 935.01


def test_templates_save_list_load_replace_delete():
    c, _, _ = setup()
    r = c.post("/api/v1/pricing-templates", json={"name": "  Universal   fixture ", "sheet": SHEET})
    assert r.status_code == 201
    t = r.json()
    assert t["name"] == "Universal fixture" and t["sheet"]["target_sl_no"] is None and t["parts"] == 3
    dup = c.post("/api/v1/pricing-templates", json={"name": "universal FIXTURE", "sheet": SHEET})
    assert dup.status_code == 409 and dup.json()["detail"]["id"] == t["id"]
    changed = {**SHEET, "margin_percent": 30}
    r = c.post("/api/v1/pricing-templates", json={"name": "universal fixture", "sheet": changed, "replace": True})
    assert r.json()["id"] == t["id"] and r.json()["sheet"]["margin_percent"] == 30
    listed = c.get("/api/v1/pricing-templates").json()
    assert [x["name"] for x in listed] == ["universal fixture"] and "sheet" not in listed[0]
    assert c.delete(f"/api/v1/pricing-templates/{t['id']}").status_code == 204
    assert c.get(f"/api/v1/pricing-templates/{t['id']}").status_code == 404
