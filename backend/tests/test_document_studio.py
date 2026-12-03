from tests.fakes import make_client

API = "/api/v1/document-studio"


def up(c, area, files, folder_id=""):
    return c.post(f"{API}/documents", data={"area": area, "folder_id": folder_id},
                  files=[("files", f) for f in files])


def test_standard_documents_take_word_and_pdf_only():
    c, db = make_client(role="user", modules=["documents"])
    r = up(c, "standard", [("ISO Quality Manual.pdf", b"%PDF", "application/pdf"),
                           ("NDA template.docx", b"PKdocx", "")])
    assert r.status_code == 201, r.text
    assert [d["name"] for d in r.json()] == ["ISO Quality Manual.pdf", "NDA template.docx"]
    assert up(c, "standard", [("photo.jpg", b"jpg", "image/jpeg")]).status_code == 400
    listed = c.get(f"{API}/documents?area=standard&search=nda").json()
    assert [d["name"] for d in listed] == ["NDA template.docx"]
    dl = c.get(f"{API}/documents/{listed[0]['id']}")
    assert dl.content == b"PKdocx" and 'filename="NDA template.docx"' in dl.headers["content-disposition"]
    assert len(db.storage.buckets["documents"]) == 2


def test_program_files_in_a_folder_per_customer():
    c, db = make_client(role="admin")
    cust = db.table("customers").insert({"company_name": "Siemens Ltd"}).execute().data[0]["id"]
    f = c.post(f"{API}/folders", json={"customer_id": cust}).json()
    assert (f["name"], f["customers"]["company_name"]) == ("Siemens Ltd", "Siemens Ltd")
    assert c.post(f"{API}/folders", json={"name": " siemens  ltd "}).status_code == 409
    other = c.post(f"{API}/folders", json={"name": "Bosch EOL program"}).json()
    r = up(c, "program", [("test plan.xlsx", b"PK", ""), ("fixture.step", b"step", ""), ("board.jpg", b"j", "image/jpeg")],
           f["id"])
    assert r.status_code == 201
    assert up(c, "program", [("x.pdf", b"x", "")]).status_code == 422  # no folder
    assert len(c.get(f"{API}/documents?area=program&folder_id={f['id']}").json()) == 3
    assert c.get(f"{API}/documents?area=program&folder_id={other['id']}").json() == []
    folders = {x["name"]: x for x in c.get(f"{API}/folders").json()}
    assert folders["Siemens Ltd"]["file_count"] == 3 and folders["Bosch EOL program"]["file_count"] == 0
    assert c.delete(f"{API}/folders/{f['id']}").status_code == 409  # not empty
    assert c.delete(f"{API}/folders/{other['id']}").status_code == 204
    assert c.put(f"{API}/folders/{f['id']}", json={"name": "Siemens - ICT programs"}).json()["name"] == "Siemens - ICT programs"


def test_only_uploader_or_admin_deletes_and_module_is_needed():
    c, db = make_client(role="user", modules=["documents"])
    doc = up(c, "standard", [("a.pdf", b"x", "application/pdf")]).json()[0]
    db.tables["documents"][0]["uploaded_by"] = "someone-else"
    assert c.delete(f"{API}/documents/{doc['id']}").status_code == 403
    from app import deps
    from app.main import app
    app.dependency_overrides[deps.get_current_user] = lambda: deps.CurrentUser(id="boss", role="admin")
    assert c.delete(f"{API}/documents/{doc['id']}").status_code == 204
    assert db.storage.buckets["documents"] == {}
    blocked, _ = make_client(role="user", modules=["quotations"])
    assert blocked.get(f"{API}/folders").status_code == 403
