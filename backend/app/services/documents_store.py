"""Document Studio: standard documents (Word/PDF) and program files in one folder per customer."""
import uuid

from fastapi import HTTPException

from app.deps import CurrentUser
from app.services.customer_pos import content_type_for, safe_name

BUCKET = "documents"
MAX_FILE_BYTES = 50 * 1024 * 1024
STANDARD_TYPES = (".pdf", ".doc", ".docx")


def _key(s: str) -> str:
    return " ".join((s or "").lower().split())


# ---- folders (program files) ------------------------------------------------------------------

def list_folders(db) -> list[dict]:
    folders = db.table("doc_folders").select("*, customers(id, company_name)").order("name").execute().data
    docs = db.table("documents").select("folder_id, size, created_at").eq("area", "program").execute().data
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


def create_folder(db, name: str, customer_id: str | None, notes: str, user_id: str) -> dict:
    if customer_id:
        rows = db.table("customers").select("id, company_name").eq("id", customer_id).execute().data
        if not rows:
            raise HTTPException(422, "Customer not found")
        name = name.strip() or rows[0]["company_name"]
    name = name.strip()
    if not name:
        raise HTTPException(422, "Give the folder a name or pick a customer")
    if db.table("doc_folders").select("id").eq("name_key", _key(name)).execute().data:
        raise HTTPException(409, f'A folder called "{name}" already exists')
    row = db.table("doc_folders").insert({"name": name, "name_key": _key(name), "customer_id": customer_id or None,
                                          "notes": notes.strip(), "created_by": user_id}).execute().data[0]
    return _folder(db, row["id"])


def rename_folder(db, fid: str, name: str, notes: str) -> dict:
    _folder(db, fid)
    name = name.strip()
    if not name:
        raise HTTPException(422, "The folder needs a name")
    clash = db.table("doc_folders").select("id").eq("name_key", _key(name)).execute().data
    if any(r["id"] != fid for r in clash):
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
    q = db.table("documents").select("*").eq("area", area).order("created_at", desc=True)
    if area == "program":
        if not folder_id:
            raise HTTPException(422, "Open a folder first")
        q = q.eq("folder_id", folder_id)
    rows = q.limit(2000).execute().data
    if search:
        s = search.lower()
        rows = [r for r in rows if s in f"{r['name']} {r.get('description', '')}".lower()]
    return rows


def add_document(db, area: str, folder_id: str | None, name: str, content: bytes, content_type: str | None,
                 description: str, user: CurrentUser) -> dict:
    if area == "standard":
        folder_id = None
        if not (name or "").lower().endswith(STANDARD_TYPES):
            raise HTTPException(400, f"{name}: standard documents must be Word (.doc, .docx) or PDF.")
    else:
        if not folder_id:
            raise HTTPException(422, "Pick the customer folder")
        _folder(db, folder_id)
    if not content:
        raise HTTPException(400, f"{name or 'The file'} is empty.")
    if len(content) > MAX_FILE_BYTES:
        raise HTTPException(413, f"{name} is larger than 50 MB.")
    clean = safe_name(name)
    ctype = content_type_for(clean, content_type)
    path = f"{area}/{folder_id or 'all'}/{uuid.uuid4().hex}-{clean}"
    db.storage.from_(BUCKET).upload(path, content, {"content-type": ctype, "upsert": "false"})
    try:
        return db.table("documents").insert({
            "area": area, "folder_id": folder_id, "name": clean, "path": path, "size": len(content),
            "content_type": ctype, "description": description.strip(), "uploaded_by": user.id,
            "uploaded_by_email": user.email or ""}).execute().data[0]
    except Exception:
        db.storage.from_(BUCKET).remove([path])
        raise


def _document(db, did: str) -> dict:
    rows = db.table("documents").select("*").eq("id", did).execute().data
    if not rows:
        raise HTTPException(404, "Document not found")
    return rows[0]


def read_document(db, did: str) -> tuple[dict, bytes]:
    d = _document(db, did)
    return d, db.storage.from_(BUCKET).download(d["path"])


def update_document(db, did: str, description: str) -> dict:
    _document(db, did)
    return db.table("documents").update({"description": description.strip()}).eq("id", did).execute().data[0]


def delete_document(db, did: str, user: CurrentUser) -> None:
    d = _document(db, did)
    if user.role != "admin" and d.get("uploaded_by") != user.id:
        raise HTTPException(403, "Only the person who uploaded it, or an admin, can delete this file.")
    db.table("documents").delete().eq("id", did).execute()
    try:
        db.storage.from_(BUCKET).remove([d["path"]])
    except Exception:
        pass
