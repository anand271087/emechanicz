"""Document Studio: standard documents (Word/PDF, optionally in category folders) and program files in one
folder per customer. Every upload, open, download and delete is logged in doc_activity (admins read it)."""
import io
import uuid
import zipfile
from datetime import date, datetime, timezone

from fastapi import HTTPException

from app.deps import CurrentUser
from app.services import users
from app.services.customer_pos import content_type_for, safe_name
from app.services.ref_no import IST, financial_year

BUCKET = "documents"
MAX_FILE_BYTES = 50 * 1024 * 1024
STANDARD_TYPES = (".pdf", ".doc", ".docx")


def _key(s: str) -> str:
    return " ".join((s or "").lower().split())


# ---- folders (program files) ------------------------------------------------------------------

def list_folders(db, area: str = "program") -> list[dict]:
    folders = [f for f in db.table("doc_folders").select("*, customers(id, company_name)").order("name").execute().data
               if (f.get("area") or "program") == area]
    docs = db.table("documents").select("folder_id, size, created_at").eq("area", area).execute().data
    stats: dict[str, dict] = {}
    for d in docs:
        s = stats.setdefault(d["folder_id"], {"count": 0, "size": 0, "last": ""})
        s["count"] += 1
        s["size"] += d.get("size") or 0
        s["last"] = max(s["last"], d.get("created_at") or "")
    return [{**f, "file_count": stats.get(f["id"], {}).get("count", 0), "total_size": stats.get(f["id"], {}).get("size", 0),
             "last_upload": stats.get(f["id"], {}).get("last") or None} for f in folders]


def _folder(db, fid: str) -> dict:
    rows = db.table("doc_folders").select("*, customers(id, company_name)").eq("id", fid).execute().data
    if not rows:
        raise HTTPException(404, "Folder not found")
    return rows[0]


def _taken(db, area: str, name: str, exclude_id: str | None = None) -> bool:
    rows = db.table("doc_folders").select("id, area").eq("name_key", _key(name)).execute().data
    return any((r.get("area") or "program") == area and r["id"] != exclude_id for r in rows)


def create_folder(db, name: str, customer_id: str | None, notes: str, user_id: str, area: str = "program") -> dict:
    if area == "standard":
        customer_id = None
    if customer_id:
        rows = db.table("customers").select("id, company_name").eq("id", customer_id).execute().data
        if not rows:
            raise HTTPException(422, "Customer not found")
        name = name.strip() or rows[0]["company_name"]
    name = name.strip()
    if not name:
        raise HTTPException(422, "Give the folder a name" + ("" if area == "standard" else " or pick a customer"))
    if _taken(db, area, name):
        raise HTTPException(409, f'A folder called "{name}" already exists')
    row = db.table("doc_folders").insert({"name": name, "name_key": _key(name), "customer_id": customer_id or None,
                                          "notes": notes.strip(), "created_by": user_id, "area": area}).execute().data[0]
    return _folder(db, row["id"])


def rename_folder(db, fid: str, name: str, notes: str) -> dict:
    f = _folder(db, fid)
    name = name.strip()
    if not name:
        raise HTTPException(422, "The folder needs a name")
    if _taken(db, f.get("area") or "program", name, exclude_id=fid):
        raise HTTPException(409, f'A folder called "{name}" already exists')
    db.table("doc_folders").update({"name": name, "name_key": _key(name), "notes": notes.strip()}).eq("id", fid).execute()
    return _folder(db, fid)


def delete_folder(db, fid: str) -> None:
    _folder(db, fid)
    if db.table("documents").select("id").eq("folder_id", fid).limit(1).execute().data:
        raise HTTPException(409, "Delete the files in this folder first.")
    db.table("doc_folders").delete().eq("id", fid).execute()


# ---- documents --------------------------------------------------------------------------------

def list_documents(db, area: str, folder_id: str = "", search: str = "") -> list[dict]:
    """A folder's files; for standard documents without folder_id, the ones not in a category folder."""
    q = db.table("documents").select("*").eq("area", area).order("created_at", desc=True)
    if area == "program" and not folder_id:
        raise HTTPException(422, "Open a folder first")
    rows = q.limit(2000).execute().data
    rows = [r for r in rows if (r.get("folder_id") or "") == folder_id]
    if search:
        s = search.lower()
        rows = [r for r in rows if s in f"{r['name']} {r.get('description', '')}".lower()]
    return rows


def add_document(db, area: str, folder_id: str | None, name: str, content: bytes, content_type: str | None,
                 description: str, user: CurrentUser) -> dict:
    if area == "standard" and not (name or "").lower().endswith(STANDARD_TYPES):
        raise HTTPException(400, f"{name}: standard documents must be Word (.doc, .docx) or PDF.")
    if area == "program" and not folder_id:
        raise HTTPException(422, "Pick the customer folder")
    folder = _folder(db, folder_id) if folder_id else None
    if folder and (folder.get("area") or "program") != area:
        raise HTTPException(422, "That folder belongs to the other area")
    if not content:
        raise HTTPException(400, f"{name or 'The file'} is empty.")
    if len(content) > MAX_FILE_BYTES:
        raise HTTPException(413, f"{name} is larger than 50 MB.")
    clean = safe_name(name)
    ctype = content_type_for(clean, content_type)
    path = f"{area}/{folder_id or 'all'}/{uuid.uuid4().hex}-{clean}"
    db.storage.from_(BUCKET).upload(path, content, {"content-type": ctype, "upsert": "false"})
    try:
        doc = db.table("documents").insert({
            "area": area, "folder_id": folder_id, "name": clean, "path": path, "size": len(content),
            "content_type": ctype, "description": description.strip(), "uploaded_by": user.id,
            "uploaded_by_email": user.email or ""}).execute().data[0]
    except Exception:
        db.storage.from_(BUCKET).remove([path])
        raise
    log(db, "upload", doc, user, folder)
    return doc


def _document(db, did: str) -> dict:
    rows = db.table("documents").select("*").eq("id", did).execute().data
    if not rows:
        raise HTTPException(404, "Document not found")
    return rows[0]


def read_document(db, did: str, user: CurrentUser, inline: bool = False) -> tuple[dict, bytes]:
    d = _document(db, did)
    content = db.storage.from_(BUCKET).download(d["path"])
    log(db, "view" if inline else "download", d, user)
    return d, content


def folder_zip(db, fid: str, user: CurrentUser) -> tuple[str, bytes]:
    """Every file in a folder as one zip (each counted as a download in the log)."""
    folder = _folder(db, fid)
    docs = db.table("documents").select("*").eq("folder_id", fid).execute().data
    if not docs:
        raise HTTPException(404, "This folder is empty.")
    buf, used = io.BytesIO(), set()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for d in sorted(docs, key=lambda x: x["name"].lower()):
            name, n = d["name"], 1
            while name.lower() in used:  # two files with the same name: "plan (2).pdf"
                n += 1
                stem, dot, ext = d["name"].rpartition(".")
                name = f"{stem} ({n}).{ext}" if dot else f"{d['name']} ({n})"
            used.add(name.lower())
            z.writestr(name, db.storage.from_(BUCKET).download(d["path"]))
            log(db, "download", d, user, folder)
    return f"{safe_name(folder['name'])}.zip", buf.getvalue()


def update_document(db, did: str, description: str) -> dict:
    _document(db, did)
    return db.table("documents").update({"description": description.strip()}).eq("id", did).execute().data[0]


def delete_document(db, did: str, user: CurrentUser) -> None:
    d = _document(db, did)
    if user.role != "admin" and d.get("uploaded_by") != user.id:
        raise HTTPException(403, "Only the person who uploaded it, or an admin, can delete this file.")
    log(db, "delete", d, user)
    db.table("documents").delete().eq("id", did).execute()
    try:
        db.storage.from_(BUCKET).remove([d["path"]])
    except Exception:
        pass


# ---- activity log (admins) --------------------------------------------------------------------

ACTIONS = ("upload", "view", "download", "delete")


def log(db, action: str, doc: dict, user: CurrentUser, folder: dict | None = None) -> None:
    if folder is None and doc.get("folder_id"):
        rows = db.table("doc_folders").select("id, name").eq("id", doc["folder_id"]).execute().data
        folder = rows[0] if rows else None
    db.table("doc_activity").insert({
        "action": action, "document_id": doc["id"], "document_name": doc["name"], "area": doc["area"],
        "folder_id": doc.get("folder_id"), "folder_name": (folder or {}).get("name", ""),
        "user_id": user.id, "user_email": user.email or "", "at": datetime.now(timezone.utc).isoformat()}).execute()


def _who(names: dict[str, str], row: dict) -> str:
    return names.get(row.get("user_id") or "") or row.get("user_email") or users.FORMER_MEMBER


def activity(db, area: str = "", folder_id: str = "", document_id: str = "", limit: int = 300) -> list[dict]:
    q = db.table("doc_activity").select("*").order("at", desc=True)
    if area:
        q = q.eq("area", area)
    if folder_id:
        q = q.eq("folder_id", folder_id)
    if document_id:
        q = q.eq("document_id", document_id)
    names = users.directory(db)
    return [{**r, "user_name": _who(names, r)} for r in q.limit(limit).execute().data]


def period_key(at: str, period: str) -> tuple[str, str]:
    """Sort key and label for a timestamp's month, quarter (of the Apr–Mar financial year) or financial year, in IST."""
    d = datetime.fromisoformat(at.replace("Z", "+00:00")).astimezone(IST).date() if "T" in at or " " in at \
        else date.fromisoformat(at[:10])
    fy = financial_year(d)
    if period == "year":
        return fy, f"FY {fy}"
    if period == "quarter":
        q = (d.month - 4) % 12 // 3 + 1
        months = ["Apr–Jun", "Jul–Sep", "Oct–Dec", "Jan–Mar"][q - 1]
        return f"{fy}-Q{q}", f"Q{q} FY {fy} ({months})"
    return d.strftime("%Y-%m"), d.strftime("%B %Y")


def summary(db, period: str = "month", area: str = "") -> list[dict]:
    """Per period, newest first: uploads, views, downloads and deletes, in total and per person."""
    q = db.table("doc_activity").select("action, at, user_id, user_email, area")
    if area:
        q = q.eq("area", area)
    names = users.directory(db)
    groups: dict[str, dict] = {}
    for r in q.limit(50000).execute().data:
        key, label = period_key(r["at"], period)
        g = groups.setdefault(key, {"key": key, "label": label, **{a: 0 for a in ACTIONS}, "people": {}})
        g[r["action"]] += 1
        who = _who(names, r)
        p = g["people"].setdefault(who, {"name": who, **{a: 0 for a in ACTIONS}})
        p[r["action"]] += 1
    out = []
    for g in sorted(groups.values(), key=lambda g: g["key"], reverse=True):
        people = sorted(g.pop("people").values(), key=lambda p: (-sum(p[a] for a in ACTIONS), p["name"]))
        out.append({**g, "people": people})
    return out
