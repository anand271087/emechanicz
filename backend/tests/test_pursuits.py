from tests.fakes import make_client
from app.services.ref_no import today_ist

BASE = "/api/v1/pursuits"


def _setup(role="admin", user_id="u1"):
    c, db = make_client(role=role, modules=["pursuits"], user_id=user_id)
    db.tables["customers"].append({"id": "c1", "company_name": "Azoox"})
    db.tables["customers"].append({"id": "c2", "company_name": "Other Co"})
    return c, db


def _new(c, **kw):
    body = {"title": "Leak test fixture", "customer_id": "c1", "received_on": "2026-12-10", "est_value": 250000, **kw}
    r = c.post(BASE, json=body)
    assert r.status_code == 201, r.text
    return r.json()


def step(p, key):
    return next(s for s in p["steps"] if s["key"] == key)


def test_module_key_is_required():
    c, _ = make_client(role="user", modules=["quotations"])
    assert c.get(BASE).status_code == 403


def test_create_numbers_and_seeds_checklist_and_first_step():
    c, db = _setup()
    p = _new(c)
    assert p["enq_no"] == "ETS/ENQ/0001/26-27" and p["quotes"]["ref_no"] == "ETS/ENQ/0001/26-27"  # the draft takes its number
    assert [r["q"] for r in p["requirements"]] == ["Part to be tested", "Number of fixtures", "Delivery expected by"]
    assert step(p, "enquiry")["status"] == "done"
    assert p["current_step"] == "requirements" and p["status"] == "open" and p["party"] == "Azoox"
    assert _new(c)["enq_no"] == "ETS/ENQ/0002/26-27"


def test_new_company_typed_or_customer_needed():
    c, _ = _setup()
    assert c.post(BASE, json={"title": "X", "received_on": "2026-12-10"}).status_code == 422
    p = _new(c, customer_id=None, prospect_name="New Prospect Pvt Ltd")
    assert p["party"] == "New Prospect Pvt Ltd" and p["customer_id"]  # added to the customer list


def test_requirements_then_quotation_is_next():
    c, _ = _setup()
    p = _new(c)
    items = [{"q": r["q"], "a": ""} for r in p["requirements"]]
    assert c.put(f"{BASE}/{p['id']}/requirements", json={"items": items, "done": True}).status_code == 422
    items[0]["a"] = "Brake valve, 3 variants"
    p = c.put(f"{BASE}/{p['id']}/requirements", json={"items": items, "done": True}).json()
    assert step(p, "requirements")["status"] == "done" and p["current_step"] == "quote"
    assert [s["key"] for s in p["steps"]] == ["enquiry", "requirements", "quote"]
    p = c.put(f"{BASE}/{p['id']}/steps/requirements", json={"action": "reopen"}).json()
    assert p["current_step"] == "requirements"


def test_steps_cant_be_skipped_or_changed_when_closed():
    c, db = _setup(role="user")
    p = _new(c)
    assert c.put(f"{BASE}/{p['id']}/steps/requirements", json={"action": "skip"}).status_code == 422
    assert c.put(f"{BASE}/{p['id']}/steps/enquiry", json={"action": "done"}).status_code == 422
    c.patch(f"{BASE}/{p['id']}/status", json={"status": "lost", "outcome_note": "Price"})
    assert c.put(f"{BASE}/{p['id']}/steps/quote", json={"action": "done"}).status_code == 422


def test_linked_quote_completes_the_quotation_step():
    c, db = _setup()
    p = _new(c)
    db.tables["quotes"].append({"id": "q1", "ref_no": "ETS/P302/26-27", "customer_id": "c1", "status": "draft",
                                "quote_date": "2026-12-12", "subtotal": 240000, "currency": "INR", "created_at": "x"})
    db.tables["quotes"].append({"id": "q2", "ref_no": "ETS/P303/26-27", "customer_id": "c2", "status": "draft",
                                "quote_date": "2026-12-12", "subtotal": 1, "currency": "INR", "created_at": "y"})
    assert c.put(f"{BASE}/{p['id']}/quote", json={"quote_id": "q2"}).status_code == 422
    p = c.put(f"{BASE}/{p['id']}/quote", json={"quote_id": "q1"}).json()
    assert step(p, "quote")["status"] == "pending" and p["has_cost_sheet"] is False
    db.tables["quote_pricing"].append({"quote_id": "q1", "sheet": {}})
    next(q for q in db.tables["quotes"] if q["id"] == "q1")["status"] = "sent"
    p = c.get(f"{BASE}/{p['id']}").json()
    assert step(p, "quote")["auto"] and step(p, "quote")["status"] == "done" and p["has_cost_sheet"] is True
    listed = c.get(f"{BASE}?status=open").json()[0]
    assert listed["current_step"] == "requirements" and listed["quotes"]["ref_no"] == "ETS/P302/26-27"


def test_won_with_po_still_creates_customer_po_and_lost_needs_reason():
    c, db = _setup()
    p = _new(c)
    assert c.post(f"{BASE}/{p['id']}/outcome", json={"result": "lost"}).status_code == 422
    p = c.post(f"{BASE}/{p['id']}/outcome", json={"result": "won", "po_no": "PO-77", "po_date": "2026-12-18"}).json()
    assert p["status"] == "won" and p["current_step"] is None
    cpo = db.tables["customer_pos"][0]
    assert cpo["po_no"] == "PO-77" and cpo["customer_id"] == "c1" and cpo["amount"] == 250000
    assert p["customer_po_id"] == cpo["id"] and cpo["project_name"] == "Leak test fixture"
    assert c.post(f"{BASE}/{p['id']}/outcome", json={"result": "lost", "note": "x"}).status_code == 422


def test_follow_ups_and_due_flag_and_filters():
    c, db = _setup()
    p = _new(c)
    assert c.post(f"{BASE}/{p['id']}/notes", json={"noted_on": "2026-12-12", "text": "Called",
                                                   "next_on": "2026-12-11"}).status_code == 422
    p = c.post(f"{BASE}/{p['id']}/notes", json={"noted_on": "2026-12-12", "text": "Sent drawing",
                                                "next_on": "2026-12-13"}).json()
    assert p["next_follow_up"] == "2026-12-13" and p["follow_up_due"] is True  # today is after 13 Dec 2026
    assert len(c.get(f"{BASE}?step=requirements").json()) == 1
    assert c.get(f"{BASE}?step=quote").json() == []
    assert len(c.get(f"{BASE}?search=leak azoox").json()) == 1
    assert c.get(f"{BASE}?status=won").json() == []


def test_delete_only_by_creator_or_admin_and_files():
    c, db = _setup(role="user", user_id="u1")
    p = _new(c)
    r = c.post(f"{BASE}/{p['id']}/files?kind=drawing", files=[("files", ("concept.pdf", b"%PDF-1", "application/pdf"))])
    assert r.status_code == 201 and r.json()["files"][0]["kind"] == "drawing"
    assert c.post(f"{BASE}/{p['id']}/files?kind=bad", files=[("files", ("a.pdf", b"x", "application/pdf"))]).status_code == 422
    other, _ = make_client(role="user", modules=["pursuits"], user_id="u2")
    from app import deps  # the clients share one app: point it back at the first database
    other.app.dependency_overrides[deps.get_db] = lambda: db
    assert other.delete(f"{BASE}/{p['id']}").status_code == 403
    c2, _ = make_client(role="user", modules=["pursuits"], user_id="u1")
    c2.app.dependency_overrides[deps.get_db] = lambda: db
    assert c2.delete(f"{BASE}/{p['id']}").status_code == 204
    assert db.tables["pursuits"] == [] and not db.storage.buckets.get("pursuit-files")


def test_checklist_admin_only_and_price_check():
    c, db = _setup(role="user")
    one = {"fixture": [{"q": "A"}], "ate": [{"q": "B"}], "custom": [{"q": "C"}]}
    assert c.put(f"{BASE}/checklist", json={"groups": one}).status_code == 403
    a, adb = _setup(role="admin")
    got = a.put(f"{BASE}/checklist", json={"groups": {**one, "fixture": [
        {"q": " Operation "}, {"q": "operation"}, {"q": "Due", "kind": "date"}, {"q": ""}]}}).json()
    assert [q["q"] for q in got["fixture"]] == ["Operation", "Due"] and got["fixture"][1]["kind"] == "date"
    assert got["fixture"][0]["key"] == "operation"
    bad = {**one, "fixture": [{"q": "Mode", "kind": "choice", "options": ["Manual"]}]}
    assert a.put(f"{BASE}/checklist", json={"groups": bad}).status_code == 422
    adb.tables["vendors"].append({"id": "v1", "name": "Omron Dealer"})
    adb.tables["purchase_orders"] += [
        {"id": "po1", "po_no": "ETS/PO/001/26-27", "po_date": "2026-11-01", "status": "sent", "vendor_id": "v1"},
        {"id": "po2", "po_no": "ETS/PO/002/26-27", "po_date": "2026-12-01", "status": "approved", "vendor_id": "v1"},
        {"id": "po3", "po_no": "ETS/PO/003/26-27", "po_date": "2026-12-05", "status": "cancelled", "vendor_id": "v1"}]
    adb.tables["po_items"] += [
        {"po_id": "po1", "description": "Proximity sensor M12", "part_no": "E2E-X4", "unit": "Nos", "qty": 2, "unit_price": 1500},
        {"po_id": "po2", "description": "Proximity sensor M12", "part_no": "E2E-X4", "unit": "Nos", "qty": 4, "unit_price": 1450},
        {"po_id": "po3", "description": "Proximity sensor M12", "part_no": "E2E-X4", "unit": "Nos", "qty": 1, "unit_price": 9}]
    adb.tables["stock_items"].append({"id": "s1", "code": "ELE-002", "name": "Proximity sensor M12", "part_no": "E2E-X4",
                                      "unit": "Nos", "active": True})
    adb.tables["stock_moves"].append({"item_id": "s1", "qty": 3})
    got = a.get(f"{BASE}/price-check?q=sensor e2e").json()
    assert [x["unit_price"] for x in got["po_lines"]] == [1450, 1500]
    assert got["po_lines"][0]["vendor"] == "Omron Dealer"
    assert got["stock"] == [{"code": "ELE-002", "name": "Proximity sensor M12", "part_no": "E2E-X4", "unit": "Nos", "on_hand": 3.0}]
    # the same check on the cost sheet, for quotation users without New Requirement
    from app import deps
    q, _ = make_client(role="user", modules=["quotations"])
    q.app.dependency_overrides[deps.get_db] = lambda: adb
    assert [x["unit_price"] for x in q.get("/api/v1/quotes/price-check?q=sensor e2e").json()["po_lines"]] == [1450, 1500]


def test_enquiry_type_saved_checked_and_filtered():
    c, _ = _setup()
    assert c.post(BASE, json={"title": "X", "customer_id": "c1", "received_on": "2026-12-10", "enquiry_type": "bogus"}).status_code == 422
    p = _new(c, enquiry_type="ict_fixture")
    assert p["enquiry_type"] == "ict_fixture"
    _new(c, enquiry_type="rework")
    assert [x["id"] for x in c.get(f"{BASE}?kind=ict_fixture").json()] == [p["id"]]


def test_options_bring_customer_contacts_and_state():
    c, db = _setup()
    db.tables["customers"][0].update(state="Karnataka", contacts=[{"name": "Mr. Rao"}], contact_person="Mr. Rao",
                                     phone="", email="", address="")
    got = next(x for x in c.get(f"{BASE}/options").json()["customers"] if x["id"] == "c1")
    assert got["state"] == "Karnataka" and got["contacts"][0]["name"] == "Mr. Rao"
    assert _new(c)["customers"]["state"] == "Karnataka"


def test_address_and_region_saved_on_the_enquiry():
    c, _ = _setup()
    p = _new(c, address="  Plot 12, Peenya\nBengaluru ", region="Karnataka")
    assert p["address"] == "Plot 12, Peenya\nBengaluru" and p["region"] == "Karnataka"
    assert _new(c, region="Germany")["region"] == "Karnataka"  # the customer now has Karnataka saved
    assert _new(c, customer_id=None, prospect_name="Abroad GmbH", region="Germany")["region"] == "Germany"
    assert c.post(BASE, json={"title": "X", "customer_id": "c1", "received_on": "2026-12-10", "region": "Karnatka"}).status_code == 422


def test_enquiry_details_fill_the_customer_list_without_overwriting():
    c, db = _setup()
    cust = db.tables["customers"][0]
    cust.update(address="", state="", contact_person="Mr. Rao", phone="98450", email="", contacts=[
        {"name": "Mr. Rao", "designation": "Purchase", "phone": "98450", "email": ""}])
    _new(c, address="Peenya, Bengaluru", region="Karnataka", contact_name="mr. rao", contact_email="rao@x.test")
    assert cust["address"] == "Peenya, Bengaluru" and cust["state"] == "Karnataka"
    assert cust["contacts"] == [{"name": "Mr. Rao", "designation": "Purchase", "phone": "98450", "email": "rao@x.test"}]
    _new(c, address="Another site, Hosur", region="Tamil Nadu", contact_name="Ms. Iyer", contact_phone="1")
    assert cust["address"] == "Peenya, Bengaluru" and cust["state"] == "Karnataka"  # saved details kept
    assert [p["name"] for p in cust["contacts"]] == ["Mr. Rao", "Ms. Iyer"] and cust["contact_person"] == "Mr. Rao"
    n = len(db.tables["customers"])
    p = _new(c, customer_id=None, prospect_name="azoox", address="X")  # same name as a saved customer
    assert p["customer_id"] == "c1" and len(db.tables["customers"]) == n


def test_status_from_the_form_needs_a_reason_and_won_stays():
    c, db = _setup()
    body = {"title": "X", "customer_id": "c1", "received_on": "2026-12-10"}
    assert c.post(BASE, json={**body, "status": "lost"}).status_code == 422
    p = c.post(BASE, json={**body, "status": "dropped", "outcome_note": "Outside our field"}).json()
    assert p["status"] == "dropped" and p["closed_on"] and p["outcome_note"] == "Outside our field"
    p = c.put(f"{BASE}/{p['id']}", json={**body, "status": "open"}).json()
    assert p["status"] == "open" and p["closed_on"] is None and p["current_step"] == "requirements"
    p = c.put(f"{BASE}/{p['id']}", json={**body, "status": "lost", "outcome_note": "Price"}).json()
    assert p["status"] == "lost" and p["outcome_note"] == "Price"
    q = _new(c)
    c.post(f"{BASE}/{q['id']}/outcome", json={"result": "won"})
    assert c.put(f"{BASE}/{q['id']}", json={**body, "status": "open"}).status_code == 422
    assert c.put(f"{BASE}/{q['id']}", json={**body, "description": "note"}).json()["status"] == "won"


def test_quotation_to_be_given_creates_a_draft_quotation():
    c, db = _setup()
    p = _new(c)
    q = next(q for q in db.tables["quotes"] if q["id"] == p["quote_id"])
    assert q["status"] == "draft" and q["customer_id"] == p["customer_id"]
    assert [i["description"] for i in db.tables["quote_items"] if i["quote_id"] == q["id"]] == [p["title"]]
    n = len(db.tables["quotes"])
    body = {k: p[k] for k in ("title", "customer_id", "received_on", "enquiry_type", "currency")}
    c.put(f"{BASE}/{p['id']}", json={**body, "status": "lost", "outcome_note": "Price"})
    assert c.put(f"{BASE}/{p['id']}", json={**body, "status": "open"}).json()["quote_id"] == q["id"]
    assert len(db.tables["quotes"]) == n  # reopening keeps the same quotation


def test_options_list_employees_for_handled_from_ets():
    c, db = _setup()
    db.tables["people"] += [{"id": "pp1", "name": "Ravi K", "active": True},
                            {"id": "pp2", "name": "anita S", "active": True},
                            {"id": "pp3", "name": "Old Staff", "active": False}]
    opts = c.get(f"{BASE}/options").json()
    assert opts["people"][:2] == ["anita S", "Ravi K"] or {"anita S", "Ravi K"} <= set(opts["people"])
    assert "Old Staff" not in opts["people"]


def test_handled_from_ets_adds_admin_names_and_skips_login_name():
    c, db = _setup()
    db.tables["people"] += [{"id": "pp1", "name": "Ravi K", "active": True}]
    opts = c.get(f"{BASE}/options").json()
    assert {"Ramya", "Yuvaraj", "Sam", "Ravi K"} <= set(opts["people"]) and opts["me"] == ""
    assert c.put(f"{BASE}/handlers", json={"names": [" Ramya ", "ramya", "Sam", ""]}).json() == ["Ramya", "Sam"]
    assert "Yuvaraj" not in c.get(f"{BASE}/options").json()["people"]
    u, _ = _setup(role="user")
    assert u.put(f"{BASE}/handlers", json={"names": ["X"]}).status_code == 403


def test_customers_saved_region_is_used_for_the_enquiry():
    c, db = _setup()
    next(x for x in db.tables["customers"] if x["id"] == "c1")["state"] = "Karnataka"
    p = _new(c, region="Tamil Nadu")
    assert p["region"] == "Karnataka"


def test_enquiry_region_from_customers_gst_when_none_saved():
    c, db = _setup()
    cust = next(x for x in db.tables["customers"] if x["id"] == "c1")
    cust["state"], cust["gst_no"] = "", "27AABCU9603R1ZM"
    assert _new(c)["region"] == "Maharashtra"


def test_list_status_dropdown_saves_with_reason():
    c, db = _setup()
    p = _new(c)
    url = f"{BASE}/{p['id']}/status"
    assert c.patch(url, json={"status": "lost"}).status_code == 422
    got = c.patch(url, json={"status": "lost", "outcome_note": "Price"}).json()
    assert got["status"] == "lost" and got["outcome_note"] == "Price" and got["closed_on"]
    got = c.patch(url, json={"status": "open"}).json()
    assert got["status"] == "open" and got["quote_id"] == p["quote_id"]
    db.tables["pursuits"][0]["status"] = "won"
    assert c.patch(url, json={"status": "dropped", "outcome_note": "x"}).status_code == 422



def _grouped(db):
    from app.services.pursuit_checklist import DEFAULT_CHECKLIST
    next(r for r in db.tables["app_settings"] if r["key"] == "pursuit_checklist")["value"] = DEFAULT_CHECKLIST


def test_questions_follow_what_they_want_and_change_with_it():
    c, db = _setup()
    _grouped(db)
    p = _new(c, enquiry_type="functional_fixture")
    reqs = {r["key"]: r for r in p["requirements"]}
    assert reqs["dut"]["upload_kind"] == "requirement" and reqs["delivery"]["kind"] == "date"
    assert reqs["install"]["kind"] == "yesno" and reqs["operation"]["options"] == ["Manual", "Semi-automatic", "Automatic"]
    assert "budget" not in " ".join(r["q"].lower() for r in p["requirements"])
    assert "instruments" in {r["key"] for r in _new(c, enquiry_type="ate_with_program")["requirements"]}
    body = {"title": "Rack", "customer_id": "c1", "received_on": "2026-12-10", "enquiry_type": "custom_rack"}
    p2 = c.put(f"{BASE}/{p['id']}", json=body).json()  # nothing answered yet: the custom list replaces it
    assert p2["requirements"][0]["key"] == "what"
    items = p2["requirements"]
    items[0]["a"] = "42U rack"
    c.put(f"{BASE}/{p['id']}/requirements", json={"items": items})
    p3 = c.put(f"{BASE}/{p['id']}", json={**body, "enquiry_type": "ict_fixture"}).json()
    assert p3["requirements"][0]["a"] == "42U rack" and p3["requirements"][0]["kind"] == "text"  # answers are kept


def test_files_can_belong_to_a_question():
    c, db = _setup()
    p = _new(c)
    r = c.post(f"{BASE}/{p['id']}/files?kind=requirement&question=dut",
               files=[("files", ("board.jpg", b"\xff\xd8img", "image/jpeg"))])
    assert r.json()["files"][0]["question"] == "dut"


def test_generate_quote_needs_requirements_and_marks_the_step():
    c, db = _setup(role="user")
    p = _new(c)
    url = f"{BASE}/{p['id']}/generate-quote"
    assert c.post(url).status_code == 422  # requirements not gathered yet
    items = [{**r, "a": "PCB X"} if i == 0 else r for i, r in enumerate(p["requirements"])]
    c.put(f"{BASE}/{p['id']}/requirements", json={"items": items, "done": True})
    p = c.post(url).json()
    assert step(p, "quote")["status"] == "done" and p["quote_id"] and step(p, "quote")["note"] == p["quotes"]["ref_no"]
    assert step(p, "quote")["name"] == "Quotation generated"
    assert c.post(url).json()["quote_id"] == p["quote_id"]  # again: same quotation, no new one
    assert len(db.tables["quotes"]) == 1


def test_generate_quote_for_a_new_company_asks_for_the_customer():
    c, db = _setup()
    p = _new(c, customer_id=None, prospect_name="Fresh Co")
    db.tables["customers"][:] = [x for x in db.tables["customers"] if x["company_name"] != "Fresh Co"]
    db.tables["pursuits"][0].update(customer_id=None, quote_id=None)  # an older enquiry with only a typed name
    items = [{**r, "a": "yes"} for r in p["requirements"][:1]]
    c.put(f"{BASE}/{p['id']}/requirements", json={"items": items, "done": True})
    r = c.post(f"{BASE}/{p['id']}/generate-quote")
    assert r.status_code == 422 and "Customer list" in r.json()["detail"]


def test_status_quotation_given_and_back_to_in_progress():
    c, db = _setup()
    p = _new(c)
    url = f"{BASE}/{p['id']}/status"
    p = c.patch(url, json={"status": "given"}).json()
    assert p["status"] == "open" and step(p, "quote")["status"] == "done"
    p = c.patch(url, json={"status": "open"}).json()
    assert step(p, "quote")["status"] == "pending"
    # the form can set it too
    body = {"title": "Leak test fixture", "customer_id": "c1", "received_on": "2026-12-10", "status": "given"}
    assert step(c.put(f"{BASE}/{p['id']}", json=body).json(), "quote")["status"] == "done"
    # a lost enquiry set to given is open again with the step done
    c.patch(url, json={"status": "lost", "outcome_note": "Price"})
    p = c.patch(url, json={"status": "given"}).json()
    assert p["status"] == "open" and step(p, "quote")["status"] == "done"


def test_sent_quotation_keeps_it_given():
    c, db = _setup()
    p = _new(c)
    next(q for q in db.tables["quotes"] if q["id"] == p["quote_id"])["status"] = "sent"
    r = c.patch(f"{BASE}/{p['id']}/status", json={"status": "open"})
    assert r.status_code == 422 and "sent" in r.json()["detail"]


def _real_checklist(db):
    from app.services.pursuit_checklist import DEFAULT_CHECKLIST
    next(s for s in db.tables["app_settings"] if s["key"] == "pursuit_checklist")["value"] = DEFAULT_CHECKLIST


QUOTE = {"ref_no": "ETS/P401/26-27", "customer_id": "c1", "kind_attn": "Mr. Rao", "quote_date": "2026-12-15",
         "items": [{"sl_no": 1, "description": "Functional test fixture for BLDC controller", "qty": 2, "unit_price": 150000}]}


def test_quotation_made_directly_gets_its_enquiry_at_step_3():
    c, db = _setup()
    _real_checklist(db)
    q = c.post("/api/v1/quotes", json=QUOTE).json()
    rows = c.get(BASE).json()
    assert len(rows) == 1
    p = c.get(f"{BASE}/{rows[0]['id']}").json()
    assert p["quote_id"] == q["id"] and p["current_step"] == "quote"
    assert step(p, "requirements")["status"] == "done" and "ETS/P401/26-27" in step(p, "requirements")["note"]
    assert p["enquiry_type"] == "functional_fixture" and p["title"] == "Functional test fixture for BLDC controller"
    assert p["contact_name"] == "Mr. Rao" and p["received_on"] == "2026-12-15" and p["est_value"] == 300000
    answers = {r["key"]: r["a"] for r in p["requirements"]}
    assert answers["dut"] == "Functional test fixture for BLDC controller" and answers["fixtures"] == "2 nos (as quoted)"
    assert answers["tests"] == "" and p["missing_answers"] == sum(1 for a in answers.values() if not a) > 0
    # editing the quotation fills only empty answers; a typed answer stays
    items = [{**r, "a": "Typed by us"} if r["key"] == "fixtures" else r for r in p["requirements"]]
    c.put(f"{BASE}/{p['id']}/requirements", json={"items": items, "done": False})
    body = {**QUOTE, "items": QUOTE["items"] + [{"sl_no": 2, "description": "Spare probes", "qty": 3, "unit_price": 100}]}
    c.put(f"/api/v1/quotes/{q['id']}", json=body)
    answers = {r["key"]: r["a"] for r in c.get(f"{BASE}/{p['id']}").json()["requirements"]}
    assert answers["fixtures"] == "Typed by us"


def test_quotation_from_an_enquiry_makes_no_second_enquiry():
    c, db = _setup()
    p = _new(c)  # gets its draft quotation
    assert p["quote_id"]
    c.put(f"/api/v1/quotes/{p['quote_id']}", json={**QUOTE, "ref_no": p["quotes"]["ref_no"]})
    c.post(f"/api/v1/quotes/{p['quote_id']}/duplicate")
    assert len(db.tables["pursuits"]) == 2  # the enquiry, plus one for the duplicate made straight away


def test_enquiries_and_quotations_share_one_number_series():
    c, db = _setup()
    p = _new(c)  # the enquiry's draft quotation takes the enquiry's number
    assert p["enq_no"].startswith("ETS/ENQ/0001/") and p["quotes"]["ref_no"] == p["enq_no"]
    fy = p["enq_no"].rsplit("/", 1)[1]
    # a quotation made straight away takes the next number, and its enquiry takes the same one
    ref = c.get("/api/v1/quotes/next-ref").json()["ref_no"]
    assert ref == f"ETS/ENQ/0002/{fy}"
    q = c.post("/api/v1/quotes", json={**QUOTE, "ref_no": ref, "quote_date": today_ist().isoformat()}).json()
    made = next(r for r in db.tables["pursuits"] if r["quote_id"] == q["id"])
    assert made["enq_no"] == ref
    assert _new(c)["enq_no"] == f"ETS/ENQ/0003/{fy}"


def test_file_with_several_kinds_and_other_note():
    c, db = _setup(role="user", user_id="u1")
    p = _new(c)
    r = c.post(f"{BASE}/{p['id']}/files?kinds=requirement,drawing,other&note=  Sample   photos ",
               files=[("files", ("a.pdf", b"%PDF-1", "application/pdf")), ("files", ("b.jpg", b"jpg", "image/jpeg"))])
    assert r.status_code == 201
    got = r.json()["files"]
    assert len(got) == 2 and all(f["kind"] == "requirement" and f["kinds"] == ["requirement", "drawing", "other"] for f in got)
    assert got[0]["kind_note"] == "Sample photos"
    # the note is kept only when "other" is one of the kinds
    r = c.post(f"{BASE}/{p['id']}/files?kinds=bom&note=ignored", files=[("files", ("c.xlsx", b"x", "application/octet-stream"))])
    f = [x for x in r.json()["files"] if x["name"] == "c.xlsx"][0]
    assert f["kind"] == "bom" and f["kinds"] == ["bom"] and f["kind_note"] == ""
    assert c.post(f"{BASE}/{p['id']}/files?kinds=bom,bad", files=[("files", ("d.pdf", b"x", "application/pdf"))]).status_code == 422
