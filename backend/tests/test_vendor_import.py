import io

from openpyxl import Workbook, load_workbook

from tests.fakes import make_client


def xlsx(rows):
    wb = Workbook()
    for r in rows:
        wb.active.append(r)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def upload(c, content, name="vendors.xlsx"):
    return c.post("/api/v1/vendors/import", files={"file": (name, content, "application/octet-stream")})


def test_import_adds_new_and_fills_in_saved_vendors():
    c, db = make_client(role="admin")
    c.post("/api/v1/vendors", json={"name": "YALE Electronic Services Pvt. Ltd.", "phone": "111"})
    content = xlsx([
        ["Our vendor list"],
        ["S.No", "Supplier Name", "Address", "GST No", "State", "Kind Attn", "Mobile", "E-mail", "Payment Terms"],
        [1, "yale electronic services pvt. ltd.", "#33, Jayanagar, Bangalore", "29aaacy0485a1zh", "Karnataka",
         "Jayashekar", 9448089683, "", "30days"],
        [2, "SN Engineering", "Peenya", "", "", "", None, "sales@sn.test", ""],
        [3, None, "row without a name is skipped"],
    ])
    r = upload(c, content)
    assert r.status_code == 200, r.text
    assert r.json() == {"added": ["SN Engineering"], "updated": ["YALE Electronic Services Pvt. Ltd."], "unchanged": 0}
    yale = next(v for v in db.tables["vendors"] if v["name"].startswith("YALE"))
    assert (yale["gstin"], yale["phone"], yale["contact_person"], yale["payment_terms"]) == (
        "29AAACY0485A1ZH", "9448089683", "Jayashekar", "30 days")
    assert upload(c, content).json() == {"added": [], "updated": [], "unchanged": 2}


def test_csv_and_bad_files():
    c, _ = make_client(role="admin")
    r = upload(c, "Vendor name,Email\nACME,a@acme.test\n".encode(), "list.csv")
    assert r.json()["added"] == ["ACME"]
    assert upload(c, b"x", "list.pdf").status_code == 400
    assert upload(c, xlsx([["Item", "Qty"], ["x", 1]])).status_code == 400


def test_template_reads_back():
    c, _ = make_client(role="admin")
    r = c.get("/api/v1/vendors/template.xlsx")
    assert r.status_code == 200
    ws = load_workbook(io.BytesIO(r.content)).active
    assert ws["A1"].value == "Vendor name" and ws["C1"].value == "Specialisation" and ws["D1"].value == "GSTIN"


def test_bank_list_layout_account_supplies_loose_terms_and_repeats():
    """A bank-style vendor list: account no beside the bank, what they supply, terms typed far right of their heading."""
    from app.services.vendor_import import read_vendors
    wb = Workbook()
    ws = wb.active
    ws.append([None])
    ws.append(["SL.No", "Vendor Name", "Proficiency", "Bank", "A/C Details", "Payment Terms"])
    ws.append([1, "Alpha Works", "Resistors", "SBI", 12345678901, None, None, None, "Credit - 30 Days"])
    ws.append([2, "Beta Tools", None, "HDFC", "00412", None])
    ws.append([3, "Beta  tools", None, "Citi", "0099", None])
    buf = io.BytesIO()
    wb.save(buf)
    alpha, beta = read_vendors(buf.getvalue(), "vendor list.xlsx")
    assert alpha["bank_details"] == "SBI A/c 12345678901"
    assert alpha["specialisation"] == "Resistors"
    assert "notes" not in alpha  # not a column in that file
    assert alpha["payment_terms"] == "30 days"
    assert beta["name"] == "Beta Tools"
    assert beta["bank_details"] == "HDFC A/c 00412\nCiti A/c 0099"


def test_credit_terms_normalised():
    from app.services.vendor_import import credit_terms
    assert credit_terms("Credit - 30 Days") == "30 days"
    assert credit_terms("45") == "45 days"
    assert credit_terms("Net 60 days") == "60 days"
    assert credit_terms("Against PI") == "Advance"
    assert credit_terms("100% advance") == "Advance"
    assert credit_terms("Immediate with Invoice") == "Immediate with Invoice"
    assert credit_terms("") == ""


def test_export_reads_back_and_overwrite_replaces_details():
    c, db = make_client(role="admin")
    c.post("/api/v1/vendors", json={"name": "Alpha Works", "gstin": "29AAAAA0000A1Z5", "payment_terms": "30 days",
                                     "bank_details": "SBI A/c 1\nHDFC A/c 2", "phone": "111"})
    c.post("/api/v1/vendors", json={"name": "Beta Tools", "location": "Hosur"})
    r = c.get("/api/v1/vendors/export.xlsx")
    assert r.status_code == 200
    # Unchanged export: nothing to do, in either mode.
    assert upload(c, r.content).json() == {"added": [], "updated": [], "unchanged": 2}
    ws = load_workbook(io.BytesIO(r.content)).active
    head = [c.value for c in ws[1]]
    alpha = next(row for row in ws.iter_rows(min_row=2) if row[0].value == "Alpha Works")
    alpha[head.index("GSTIN")].value = None          # emptied in Excel
    alpha[head.index("Credit terms")].value = "60"   # changed
    buf = io.BytesIO()
    ws.parent.save(buf)
    edited = buf.getvalue()

    upload(c, edited)  # merge: a blank cell keeps the saved GSTIN
    a = next(v for v in db.tables["vendors"] if v["name"] == "Alpha Works")
    assert (a["gstin"], a["payment_terms"]) == ("29AAAAA0000A1Z5", "60 days")

    res = c.post("/api/v1/vendors/import", data={"mode": "overwrite"},
                 files={"file": ("Vendor list.xlsx", edited, "application/octet-stream")}).json()
    assert res == {"added": [], "updated": ["Alpha Works"], "unchanged": 1}
    a = next(v for v in db.tables["vendors"] if v["name"] == "Alpha Works")
    assert (a["gstin"], a["payment_terms"], a["bank_details"], a["phone"]) == ("", "60 days", "SBI A/c 1\nHDFC A/c 2", "111")


def test_overwrite_leaves_columns_the_file_lacks():
    c, db = make_client(role="admin")
    c.post("/api/v1/vendors", json={"name": "Alpha Works", "gstin": "29AAAAA0000A1Z5", "phone": "111"})
    res = c.post("/api/v1/vendors/import", data={"mode": "overwrite"},
                 files={"file": ("v.xlsx", xlsx([["Vendor name", "Phone"], ["Alpha Works", None]]), "x")}).json()
    assert res["updated"] == ["Alpha Works"]
    a = db.tables["vendors"][0]
    assert (a["gstin"], a["phone"]) == ("29AAAAA0000A1Z5", "")
