from fastapi.testclient import TestClient

from app.main import app
from tests.fakes import make_client


def test_requires_login():
    r = TestClient(app).get("/api/v1/customers")
    assert r.status_code == 401


def test_create_and_list():
    c, _ = make_client()
    r = c.post("/api/v1/customers", json={"company_name": "Yale Electronics",
                                          "contact_person": "Mr Jayashekar R"})
    assert r.status_code == 201
    assert r.json()["id"]
    listed = c.get("/api/v1/customers").json()
    assert [x["company_name"] for x in listed] == ["Yale Electronics"]


def test_search_filters_by_name():
    c, _ = make_client()
    c.post("/api/v1/customers", json={"company_name": "Yale Electronics"})
    c.post("/api/v1/customers", json={"company_name": "MaxEye Technologies"})
    names = [x["company_name"] for x in c.get("/api/v1/customers?search=max").json()]
    assert names == ["MaxEye Technologies"]


def test_blank_company_name_rejected():
    c, _ = make_client()
    assert c.post("/api/v1/customers", json={"company_name": "  "}).status_code == 422


def test_update_customer():
    c, _ = make_client()
    cid = c.post("/api/v1/customers", json={"company_name": "Yale"}).json()["id"]
    r = c.put(f"/api/v1/customers/{cid}", json={"company_name": "Yale Ltd", "email": "a@y.com"})
    assert r.status_code == 200 and r.json()["email"] == "a@y.com"


def test_update_missing_customer_404():
    c, _ = make_client()
    assert c.put("/api/v1/customers/nope", json={"company_name": "X"}).status_code == 404


def test_delete_customer_with_quotes_blocked():
    c, db = make_client()
    cid = c.post("/api/v1/customers", json={"company_name": "Yale"}).json()["id"]
    db.tables["quotes"].append({"id": "q1", "customer_id": cid, "ref_no": "R1"})
    assert c.delete(f"/api/v1/customers/{cid}").status_code == 409


def test_delete_customer():
    c, _ = make_client()
    cid = c.post("/api/v1/customers", json={"company_name": "Yale"}).json()["id"]
    assert c.delete(f"/api/v1/customers/{cid}").status_code == 204
    assert c.get("/api/v1/customers").json() == []


def test_state_and_several_contacts_first_is_main():
    c, db = make_client(role="admin")
    assert c.post("/api/v1/customers", json={"company_name": "X", "state": "Karnatka"}).status_code == 422
    r = c.post("/api/v1/customers", json={
        "company_name": "Yale Electronics", "state": "Karnataka", "address": "Peenya, Bengaluru",
        "contacts": [{"name": " ", "phone": ""}, {"name": "Mr. Rao", "designation": "Purchase", "phone": "98450", "email": "rao@y.test"},
                     {"name": "Ms. Iyer", "designation": "Quality"}]})
    assert r.status_code == 201, r.text
    got = r.json()
    assert got["state"] == "Karnataka" and [p["name"] for p in got["contacts"]] == ["Mr. Rao", "Ms. Iyer"]
    assert (got["contact_person"], got["phone"], got["email"]) == ("Mr. Rao", "98450", "rao@y.test")
    assert "Tamil Nadu" in c.get("/api/v1/customers/states").json()


def test_old_form_without_contact_list_keeps_main_contact():
    c, db = make_client(role="admin")
    got = c.post("/api/v1/customers", json={"company_name": "Old Style", "contact_person": "Mr. A", "phone": "1"}).json()
    assert got["contacts"] == [{"name": "Mr. A", "designation": "", "phone": "1", "email": ""}] and got["state"] == ""


def test_outside_india_takes_a_typed_country_but_misspelt_states_are_refused():
    c, db = make_client(role="admin")
    r = c.post("/api/v1/customers", json={"company_name": "Bosch GmbH", "state": "  Germany "})
    assert r.status_code == 201 and r.json()["state"] == "Germany"
    r = c.post("/api/v1/customers", json={"company_name": "Y", "state": "Tamilnadu"})
    assert r.status_code == 422 and "Tamil Nadu" in r.text


def test_same_company_or_gst_cannot_be_added_twice():
    c, db = make_client(role="admin")
    a = c.post("/api/v1/customers", json={"company_name": "Enphase Solar Energy Pvt Ltd", "gst_no": "29AAECE7259C1ZJ"}).json()
    assert c.post("/api/v1/customers", json={"company_name": "enphase solar energy pvt. ltd"}).status_code == 409
    assert c.post("/api/v1/customers", json={"company_name": "Other", "gst_no": "29aaece7259c1zj"}).status_code == 409
    assert c.put(f"/api/v1/customers/{a['id']}", json={"company_name": "Enphase Solar Energy Pvt Ltd", "address": "x"}).status_code == 200


def test_address_lookup_shapes_openstreetmap_results_and_tries_india_first():
    import httpx
    from app.services import address_lookup
    hit = {"name": "Bosch Spark.NXT", "display_name": "Bosch Spark.NXT, Adugodi, Bengaluru, Karnataka, India",
           "address": {"road": "Hosur Road", "suburb": "Adugodi", "city": "Bengaluru", "state": "Karnataka",
                       "postcode": "560030", "country": "India", "country_code": "in"}}
    abroad = {"name": "Bosch", "display_name": "Bosch, Stuttgart, Germany",
              "address": {"city": "Stuttgart", "state": "Baden-Württemberg", "country": "Germany", "country_code": "de"}}
    calls = []

    def handler(request):
        calls.append(dict(request.url.params))
        india = request.url.params.get("countrycodes") == "in"
        return httpx.Response(200, json=[hit] if "Spark" in request.url.params["q"] else ([] if india else [abroad]))

    client = httpx.Client(transport=httpx.MockTransport(handler))
    got = address_lookup.lookup("Bosch Spark", client)
    assert got[0]["address"] == "Hosur Road, Adugodi, Bengaluru\n560030" and got[0]["region"] == "Karnataka"
    assert calls[0]["countrycodes"] == "in" and len(calls) == 1
    got = address_lookup.lookup("Bosch Stuttgart", client)
    assert got[0]["region"] == "Germany" and got[0]["india"] is False and len(calls) == 3
    c, _ = make_client(role="user")
    assert c.get("/api/v1/customers/address-lookup?q=ab").status_code == 422


def test_region_is_worked_out_from_gst_then_address():
    from app.services.regions import guess_region
    assert guess_region("29AABCU9603R1ZM", "") == "Karnataka"
    assert guess_region("", "Plot 4, SIPCOT, Sriperumbudur, Chennai 602105") == "Tamil Nadu"
    assert guess_region("", "Pune and Chennai offices") == ""
    assert guess_region("bad", "") == ""
    c, _ = make_client(role="admin")
    r = c.post("/api/v1/customers", json={"company_name": "Gst Co", "gst_no": "33AABCU9603R1ZM"})
    assert r.json()["state"] == "Tamil Nadu"
    r = c.post("/api/v1/customers", json={"company_name": "Picked Co", "gst_no": "33AABCU9603R2ZM", "state": "Kerala"})
    assert r.json()["state"] == "Kerala"
