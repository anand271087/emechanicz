"""Purchase orders received from customers: the record, its uploaded files, and what we bought against it."""
import mimetypes
import re
import uuid
from datetime import datetime, timezone
from decimal import Decimal

from fastapi import HTTPException

from app.schemas.customer_po import CustomerPoIn

BUCKET = "customer-pos"
MAX_FILE_BYTES = 25 * 1024 * 1024
SELECT = "*, customers(id, company_name), quotes(id, ref_no), customer_po_files(*)"
STATUS_LABELS = {"received": "PO Received", "in_progress": "In Progress", "on_hold": "On Hold",
                 "cancelled": "Cancelled", "closed": "Closed"}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _purchases(db, ids: list[str]) -> dict[str, dict]:
    """Our POs to vendors raised against these customer POs (cancelled ones left out)."""
    if not ids:
        return {}
    rows = db.table("purchase_orders").select("id, customer_po_id, subtotal, grand_total, status").in_(
        "customer_po_id", ids).execute().data
    out: dict[str, dict] = {}
    for r in rows:
        if r["status"] == "cancelled":
            continue
        t = out.setdefault(r["customer_po_id"], {"count": 0, "subtotal": Decimal(0), "grand_total": Decimal(0)})
        t["count"] += 1
        t["subtotal"] += Decimal(str(r["subtotal"] or 0))
        t["grand_total"] += Decimal(str(r["grand_total"] or 0))
    return out


def _shape(row: dict, bought: dict | None) -> dict:
    files = sorted(row.pop("customer_po_files", None) or [], key=lambda f: f.get("created_at") or "")
    b = bought or {"count": 0, "subtotal": Decimal(0), "grand_total": Decimal(0)}
    return {**row, "files": files, "purchase_count": b["count"], "purchase_subtotal": float(b["subtotal"]),
            "purchase_total": float(b["grand_total"])}


def list_customer_pos(db, search: str = "", status: str = "", customer_id: str = "") -> list[dict]:
    q = db.table("customer_pos").select(SELECT).order("created_at", desc=True)
    if status:
        q = q.eq("status", status)
    if customer_id:
        q = q.eq("customer_id", customer_id)
    rows = q.limit(2000).execute().data
    if search:
        s = search.lower()
        rows = [r for r in rows if s in " ".join([
            r["po_no"], r.get("project_name", ""), r.get("description", ""),
            (r.get("customers") or {}).get("company_name", ""),
            *(f["name"] for f in r.get("customer_po_files") or [])]).lower()]
    bought = _purchases(db, [r["id"] for r in rows])
    return [_shape(r, bought.get(r["id"])) for r in rows]


def fetch(db, cid: str) -> dict:
    rows = db.table("customer_pos").select(SELECT).eq("id", cid).execute().data
    if not rows:
        raise HTTPException(404, "Customer PO not found")
    return _shape(rows[0], _purchases(db, [cid]).get(cid))


def _row(db, body: CustomerPoIn) -> dict:
    if not db.table("customers").select("id").eq("id", body.customer_id).execute().data:
        raise HTTPException(422, "Customer not found")
    if body.quote_id and not db.table("quotes").select("id").eq("id", body.quote_id).execute().data:
        raise HTTPException(422, "Linked quotation not found")
    return {"customer_id": body.customer_id, "po_no": body.po_no,
            "po_date": body.po_date.isoformat() if body.po_date else None,
            "project_name": body.project_name.strip(), "description": body.description.strip(),
            "quote_id": body.quote_id or None, "amount": body.amount, "quantity": body.quantity, "currency": body.currency,
            "status": body.status, "notes": body.notes.strip()}


def _same_no(db, body: CustomerPoIn, exclude_id: str | None = None) -> bool:
    key = " ".join(body.po_no.lower().split())
    rows = db.table("customer_pos").select("id, po_no").eq("customer_id", body.customer_id).execute().data
    return any(" ".join(r["po_no"].lower().split()) == key and r["id"] != exclude_id for r in rows)


def create(db, body: CustomerPoIn, user_id: str) -> dict:
    row = _row(db, body)
    if _same_no(db, body):
        raise HTTPException(409, f"PO {body.po_no} from this customer is already saved")
    new = db.table("customer_pos").insert({**row, "created_by": user_id}).execute().data[0]
    return fetch(db, new["id"])


def set_status(db, cid: str, status: str) -> dict:
    fetch(db, cid)
    db.table("customer_pos").update({"status": status}).eq("id", cid).execute()
    return fetch(db, cid)


def update(db, cid: str, body: CustomerPoIn) -> dict:
    fetch(db, cid)
    row = _row(db, body)
    if _same_no(db, body, exclude_id=cid):
        raise HTTPException(409, f"PO {body.po_no} from this customer is already saved")
    db.table("customer_pos").update({**row, "updated_at": _now()}).eq("id", cid).execute()
    return fetch(db, cid)


def delete(db, cid: str) -> None:
    po = fetch(db, cid)
    paths = [f["path"] for f in po["files"]]
    db.table("customer_pos").delete().eq("id", cid).execute()
    if paths:
        try:
            db.storage.from_(BUCKET).remove(paths)
        except Exception:  # the record is gone; a leftover file in the private bucket harms nothing
            pass


# ---- files ------------------------------------------------------------------------------------

def safe_name(name: str) -> str:
    base = re.sub(r"[^A-Za-z0-9 ._()-]", "_", (name or "").strip().replace("\\", "/").split("/")[-1])
    return base.strip(" .")[:150] or "file"


def content_type_for(name: str, given: str | None) -> str:
    """The browser's type, or a guess from the file name when it sent none."""
    if given and given != "application/octet-stream":
        return given
    return mimetypes.guess_type(name)[0] or "application/octet-stream"


def add_file(db, cid: str, name: str, content: bytes, content_type: str | None, user_id: str) -> dict:
    fetch(db, cid)
    if not content:
        raise HTTPException(400, f"{name or 'The file'} is empty.")
    if len(content) > MAX_FILE_BYTES:
        raise HTTPException(413, f"{name} is larger than 25 MB.")
    clean = safe_name(name)
    ctype = content_type_for(clean, content_type)
    path = f"{cid}/{uuid.uuid4().hex}-{clean}"
    db.storage.from_(BUCKET).upload(path, content, {"content-type": ctype, "upsert": "false"})
    try:
        return db.table("customer_po_files").insert({
            "customer_po_id": cid, "name": clean, "path": path, "size": len(content), "content_type": ctype,
            "uploaded_by": user_id}).execute().data[0]
    except Exception:
        db.storage.from_(BUCKET).remove([path])
        raise


def _file(db, cid: str, fid: str) -> dict:
    rows = db.table("customer_po_files").select("*").eq("id", fid).eq("customer_po_id", cid).execute().data
    if not rows:
        raise HTTPException(404, "File not found")
    return rows[0]


def read_file(db, cid: str, fid: str) -> tuple[dict, bytes]:
    f = _file(db, cid, fid)
    return f, db.storage.from_(BUCKET).download(f["path"])


def delete_file(db, cid: str, fid: str) -> None:
    f = _file(db, cid, fid)
    db.table("customer_po_files").delete().eq("id", fid).execute()
    try:
        db.storage.from_(BUCKET).remove([f["path"]])
    except Exception:
        pass


def options(db) -> list[dict]:
    """Customer POs a purchase can be linked to (for members with Purchase Orders but not Customer POs)."""
    rows = db.table("customer_pos").select("id, po_no, project_name, customer_id, status, customers(id, company_name)"
                                           ).order("created_at", desc=True).limit(1000).execute().data
    return [{"id": r["id"], "po_no": r["po_no"], "project_name": r.get("project_name", ""),
             "customer_id": r.get("customer_id"), "customer": (r.get("customers") or {}).get("company_name", ""),
             "status": r["status"]} for r in rows]
