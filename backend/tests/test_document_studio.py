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


def test_standard_category_folders_separate_from_program_folders():
    c, db = make_client(role="admin")
    std = c.post(f"{API}/folders", json={"area": "standard", "name": "Quality"})
    assert std.status_code == 201 and std.json()["area"] == "standard"
    assert c.post(f"{API}/folders", json={"area": "program", "name": "Quality"}).status_code == 201  # other area: fine
    assert c.post(f"{API}/folders", json={"area": "standard", "name": " quality "}).status_code == 409
    fid = std.json()["id"]
    assert up(c, "standard", [("Manual.pdf", b"%PDF", "application/pdf")], fid).status_code == 201
    assert up(c, "standard", [("Loose.pdf", b"%PDF", "application/pdf")]).status_code == 201
    assert [d["name"] for d in c.get(f"{API}/documents?area=standard&folder_id={fid}").json()] == ["Manual.pdf"]
    assert [d["name"] for d in c.get(f"{API}/documents?area=standard").json()] == ["Loose.pdf"]
    folders = c.get(f"{API}/folders?area=standard").json()
    assert [(f["name"], f["file_count"]) for f in folders] == [("Quality", 1)]
    assert [f["name"] for f in c.get(f"{API}/folders").json()] == ["Quality"]  # program list: only its own
    prog = c.get(f"{API}/folders").json()[0]["id"]
    assert up(c, "standard", [("x.pdf", b"%PDF", "application/pdf")], prog).status_code == 422


def test_activity_log_summary_and_zip():
    c, db = make_client(role="admin")
    fid = c.post(f"{API}/folders", json={"name": "Bosch"}).json()["id"]
    docs = up(c, "program", [("plan.xlsx", b"x1", ""), ("plan.xlsx", b"x2", ""), ("prog.zip", b"z", "")], fid).json()
    c.get(f"{API}/documents/{docs[0]['id']}?inline=true")
    c.get(f"{API}/documents/{docs[0]['id']}")
    z = c.get(f"{API}/folders/{fid}/zip")
    assert z.status_code == 200 and 'filename="Bosch.zip"' in z.headers["content-disposition"]
    import io
    import zipfile
    assert sorted(zipfile.ZipFile(io.BytesIO(z.content)).namelist()) == ["plan (2).xlsx", "plan.xlsx", "prog.zip"]
    assert c.delete(f"{API}/documents/{docs[2]['id']}").status_code == 204

    log = c.get(f"{API}/activity?folder_id={fid}").json()
    actions = sorted(r["action"] for r in log)
    assert actions == ["delete"] + ["download"] * 4 + ["upload"] * 3 + ["view"]
    assert all(r["folder_name"] == "Bosch" and r["user_name"] for r in log)
    one = c.get(f"{API}/activity?document_id={docs[0]['id']}").json()
    assert sorted(r["action"] for r in one) == ["download", "download", "upload", "view"]

    for period in ("month", "quarter", "year"):
        s = c.get(f"{API}/activity/summary?period={period}&area=program").json()
        assert len(s) == 1 and (s[0]["upload"], s[0]["view"], s[0]["download"], s[0]["delete"]) == (3, 1, 4, 1)
        assert s[0]["people"][0]["upload"] == 3

    member, _ = make_client(role="user", modules=["documents"])
    assert member.get(f"{API}/activity").status_code == 403
    assert member.get(f"{API}/activity/summary").status_code == 403


def test_period_labels():
    from app.services.documents_store import period_key
    assert period_key("2026-12-06T05:00:00+00:00", "month") == ("2026-12", "December 2026")
    assert period_key("2026-12-06T05:00:00+00:00", "quarter") == ("26-27-Q3", "Q3 FY 26-27 (Oct–Dec)")
    assert period_key("2027-02-01T05:00:00+00:00", "quarter") == ("26-27-Q4", "Q4 FY 26-27 (Jan–Mar)")
    assert period_key("2026-04-01T00:00:00+05:30", "year") == ("26-27", "FY 26-27")
    assert period_key("2026-03-31T20:00:00+00:00", "month")[0] == "2026-04"  # IST is already 1 April
