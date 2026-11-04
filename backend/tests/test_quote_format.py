from tests.fakes import make_client


def setup():
    c, db = make_client()
    cid = c.post("/api/v1/customers", json={"company_name": "Acme Solar Pvt Ltd"}).json()["id"]
    return c, db, cid


def body(cid, **over):
    b = {"ref_no": "ETS/P900/26-27", "customer_id": cid, "quote_date": "2026-11-04",
         "items": [{"sl_no": 1, "description": "Test fixture", "qty": 2, "unit_price": 9045}]}
    return {**b, **over}


DETAILS = {"project_title": "FX-100 Universal FT Fixture", "introduction": "Intro for {customer}",
           "overview": "Aluminium casing", "deliverables": ["Fixture", "Pallet"],
           "order_address": "Emechanicz\nBengaluru",
           "sales_contact": {"name": "Mrs. Ramya", "mobile": "99805 92929", "email": "sales@emechanicz.com"},
           "technical_contact": {"name": "Mr. Prasanth", "mobile": "9952706205", "email": "prasanth@emechanicz.com"},
           "bank_details": ["Name of the Bank: State Bank of India"], "terms_after": ["Validity: 30 days"],
           "closing": "Thank you"}


def test_new_quote_defaults_to_standard_inr():
    c, _, cid = setup()
    q = c.post("/api/v1/quotes", json=body(cid)).json()
    assert (q["format"], q["currency"]) == ("standard", "INR")
    assert q["amount_in_words"] == "Eighteen Thousand Ninety Only"


def test_detailed_usd_quote_keeps_its_details():
    c, _, cid = setup()
    q = c.post("/api/v1/quotes", json=body(cid, format="detailed", currency="USD", details=DETAILS)).json()
    assert (q["format"], q["currency"]) == ("detailed", "USD")
    assert q["details"]["technical_contact"]["name"] == "Mr. Prasanth"
    assert q["details"]["deliverables"] == ["Fixture", "Pallet"]
    assert q["amount_in_words"] == "Eighteen Thousand Ninety Only"
    assert q["subtotal"] == 18090


def test_usd_words_on_update():
    c, _, cid = setup()
    qid = c.post("/api/v1/quotes", json=body(cid)).json()["id"]
    q = c.put(f"/api/v1/quotes/{qid}", json=body(cid, currency="USD",
              items=[{"sl_no": 1, "description": "Fixture", "qty": 1, "unit_price": 9045.5}])).json()
    assert q["amount_in_words"] == "Nine Thousand Forty Five and Fifty Cents Only"


def test_unknown_format_or_currency_rejected():
    c, _, cid = setup()
    assert c.post("/api/v1/quotes", json=body(cid, format="fancy")).status_code == 422
    assert c.post("/api/v1/quotes", json=body(cid, currency="EUR")).status_code == 422


def test_duplicate_keeps_format_currency_and_details():
    c, _, cid = setup()
    qid = c.post("/api/v1/quotes", json=body(cid, format="detailed", currency="USD", details=DETAILS)).json()["id"]
    dup = c.post(f"/api/v1/quotes/{qid}/duplicate").json()
    assert (dup["format"], dup["currency"]) == ("detailed", "USD")
    assert dup["details"]["project_title"] == DETAILS["project_title"]


def test_detailed_defaults_readable_and_editable_by_admin():
    c, db = make_client(role="admin")
    db.tables["app_settings"].append({"key": "detailed_defaults", "value": {"introduction": "x"}})
    r = c.put("/api/v1/settings/detailed_defaults", json={"value": {
        "cover_address": "Emechanicz", "introduction": "Hello {customer}", "overview": "", "terms": ["Net 30"],
        "order_address": "Addr", "sales_contact": {"name": "Ramya", "mobile": "1", "email": "s@e.com"},
        "technical_contact": {"name": "", "mobile": "", "email": ""}, "bank_details": ["SBI"],
        "terms_after": ["Validity"], "closing": "Thanks"}})
    assert r.status_code == 200, r.text
    assert c.get("/api/v1/settings").json()["detailed_defaults"]["introduction"] == "Hello {customer}"
