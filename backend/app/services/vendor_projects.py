"""Vendor projects: work given to a vendor, with parts and quantities, a timeline, progress notes and designs."""
import uuid
from datetime import date, datetime, timezone
from decimal import Decimal

from fastapi import HTTPException

from app.schemas.vendor_project import VendorProjectIn, VpNoteIn
from app.services.customer_pos import content_type_for, options as customer_po_options, safe_name
from app.services.ref_no import today_ist

BUCKET = "vendor-project-files"
MAX_FILE_BYTES = 50 * 1024 * 1024
SELECT = ("*, vendors(id, name, specialisation, location, phone, email, contact_person), "
          "customers(id, company_name), customer_pos(id, po_no, project_name), vp_parts(*), vp_notes(*), vp_files(*)")
CLOSED = ("completed", "cancelled")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _d(v) -> Decimal:
    return Decimal(str(v or 0))


def _key(s: str) -> str:
    return " ".join((s or "").lower().split())


def _shape(row: dict, today: date) -> dict:
    parts = sorted(row.pop("vp_parts", None) or [], key=lambda p: p["sl_no"])
    notes = sorted(row.pop("vp_notes", None) or [], key=lambda n: (n["noted_on"], n.get("created_at") or ""),
                   reverse=True)
    files = sorted(row.pop("vp_files", None) or [], key=lambda f: f.get("created_at") or "")
    qty = sum((_d(p["qty"]) for p in parts), Decimal(0))
    done = sum((min(_d(p["delivered_qty"]), _d(p["qty"])) for p in parts), Decimal(0))
    due = date.fromisoformat(row["due_on"]) if row.get("due_on") else None
    open_ = row["status"] not in CLOSED
    return {**row, "parts": parts, "notes": notes, "files": files,
            "total_qty": float(qty), "delivered_qty": float(done),
            "progress": round(float(done / qty * 100)) if qty else 0,
            "overdue": bool(open_ and due and due < today),
            "days_left": (due - today).days if open_ and due else None}


def fetch(db, pid: str) -> dict:
    rows = db.table("vendor_projects").select(SELECT).eq("id", pid).execute().data
    if not rows:
        raise HTTPException(404, "Vendor project not found")
    return _shape(rows[0], today_ist())


def list_projects(db, search: str = "", status: str = "", vendor_id: str = "", customer_id: str = "") -> list[dict]:
    q = db.table("vendor_projects").select(SELECT).order("given_on", desc=True)
    if vendor_id:
        q = q.eq("vendor_id", vendor_id)
    if customer_id:
        q = q.eq("customer_id", customer_id)
    today = today_ist()
    out = []
    for row in q.limit(2000).execute().data:
        p = _shape(row, today)
        if status == "overdue" and not p["overdue"]:
            continue
        if status == "open" and p["status"] in CLOSED:
            continue
        if status and status not in ("overdue", "open") and p["status"] != status:
            continue
        if search:
            hay = " ".join([p["title"], p["description"], (p.get("vendors") or {}).get("name", ""),
                            (p.get("customers") or {}).get("company_name", ""), p.get("project_name", ""),
                            p.get("customer_po_no", ""), *(x["description"] + " " + x["part_no"] for x in p["parts"])
                            ]).lower()
            if not all(w in hay for w in search.lower().split()):
                continue
        p["latest_note"] = p["notes"][0] if p["notes"] else None
        p["file_count"] = len(p["files"])
        del p["notes"], p["files"]
        out.append(p)
    return out


def options(db) -> dict:
    """Vendors and customer POs to choose from, for members without the Vendor Purchase Orders module."""
    vendors = db.table("vendors").select("id, name, specialisation, location, address, gstin, payment_terms").order(
        "name").execute().data
    return {"vendors": vendors, "customer_pos": customer_po_options(db)}


def _row(db, body: VendorProjectIn) -> dict:
    if not db.table("vendors").select("id").eq("id", body.vendor_id).execute().data:
        raise HTTPException(422, "Vendor not found")
    if body.due_on and body.due_on < body.given_on:
        raise HTTPException(422, "The due date is before the date the work was given.")
    customer_id, project = body.customer_id or None, body.project_name.strip()
    cpo_id, cpo_no = body.customer_po_id or None, body.customer_po_no.strip()
    if cpo_id:
        rows = db.table("customer_pos").select("id, customer_id, project_name, po_no").eq("id", cpo_id).execute().data
        if not rows:
            raise HTTPException(422, "Customer PO not found")
        if customer_id and rows[0]["customer_id"] and customer_id != rows[0]["customer_id"]:
            raise HTTPException(422, "That customer PO belongs to a different customer")
        customer_id = customer_id or rows[0]["customer_id"]
        project = project or rows[0].get("project_name", "")
        cpo_no = cpo_no or rows[0]["po_no"]
    elif cpo_no and customer_id:  # a typed number that matches a saved customer PO is linked to it
        saved = db.table("customer_pos").select("id, po_no").eq("customer_id", customer_id).execute().data
        cpo_id = next((r["id"] for r in saved if _key(r["po_no"]) == _key(cpo_no)), None)
    if customer_id and not db.table("customers").select("id").eq("id", customer_id).execute().data:
        raise HTTPException(422, "Customer not found")
    for n, p in enumerate(body.parts, start=1):
        if p.delivered_qty > p.qty:
            raise HTTPException(422, f"Part {n}: delivered ({p.delivered_qty:g}) is more than the quantity ({p.qty:g}).")
    status, completed = body.status, body.completed_on
    if completed and status not in CLOSED:
        status = "completed"
    if status == "completed" and not completed:
        completed = today_ist()
    if status != "completed" and status != "cancelled":
        completed = None
    return {"title": body.title, "vendor_id": body.vendor_id, "description": body.description.strip(),
            "customer_id": customer_id, "customer_po_id": cpo_id, "customer_po_no": cpo_no, "project_name": project,
            "given_on": body.given_on.isoformat(), "due_on": body.due_on.isoformat() if body.due_on else None,
            "completed_on": completed.isoformat() if completed else None, "status": status}


def _replace_parts(db, pid: str, body: VendorProjectIn) -> None:
    db.table("vp_parts").delete().eq("project_id", pid).execute()
    if body.parts:
        db.table("vp_parts").insert([{"project_id": pid, "sl_no": n, "description": p.description,
                                      "part_no": p.part_no.strip(), "qty": p.qty, "unit": p.unit.strip() or "Nos",
                                      "delivered_qty": p.delivered_qty}
                                     for n, p in enumerate(body.parts, start=1)]).execute()


def create(db, body: VendorProjectIn, user_id: str) -> dict:
    row = db.table("vendor_projects").insert({**_row(db, body), "created_by": user_id}).execute().data[0]
    _replace_parts(db, row["id"], body)
    return fetch(db, row["id"])


def update(db, pid: str, body: VendorProjectIn) -> dict:
    fetch(db, pid)
    db.table("vendor_projects").update({**_row(db, body), "updated_at": _now()}).eq("id", pid).execute()
    _replace_parts(db, pid, body)
    return fetch(db, pid)


def delete(db, pid: str) -> None:
    p = fetch(db, pid)
    db.table("vendor_projects").delete().eq("id", pid).execute()
    _remove_stored(db, [f["path"] for f in p["files"]])


# ---- progress notes ---------------------------------------------------------------------------

def add_note(db, pid: str, body: VpNoteIn, user_id: str) -> dict:
    fetch(db, pid)
    db.table("vp_notes").insert({"project_id": pid, "noted_on": body.noted_on.isoformat(), "text": body.text,
                                 "created_by": user_id}).execute()
    db.table("vendor_projects").update({"updated_at": _now()}).eq("id", pid).execute()
    return fetch(db, pid)


def delete_note(db, pid: str, nid: str) -> dict:
    if not any(n["id"] == nid for n in fetch(db, pid)["notes"]):
        raise HTTPException(404, "Update not found")
    db.table("vp_notes").delete().eq("id", nid).execute()
    return fetch(db, pid)


# ---- design files -----------------------------------------------------------------------------

def _remove_stored(db, paths: list[str]) -> None:
    if paths:
        try:
            db.storage.from_(BUCKET).remove(paths)
        except Exception:  # the record is gone; a leftover file in the private bucket harms nothing
            pass


def add_file(db, pid: str, name: str, content: bytes, content_type: str | None, user_id: str) -> None:
    fetch(db, pid)
    if not content:
        raise HTTPException(400, f"{name or 'The file'} is empty.")
    if len(content) > MAX_FILE_BYTES:
        raise HTTPException(413, f"{name} is larger than 50 MB.")
    clean = safe_name(name)
    ctype = content_type_for(clean, content_type)
    path = f"{pid}/{uuid.uuid4().hex}-{clean}"
    db.storage.from_(BUCKET).upload(path, content, {"content-type": ctype, "upsert": "false"})
    try:
        db.table("vp_files").insert({"project_id": pid, "name": clean, "path": path, "size": len(content),
                                     "content_type": ctype, "uploaded_by": user_id}).execute()
    except Exception:
        _remove_stored(db, [path])
        raise


def _file(db, pid: str, fid: str) -> dict:
    rows = db.table("vp_files").select("*").eq("id", fid).eq("project_id", pid).execute().data
    if not rows:
        raise HTTPException(404, "File not found")
    return rows[0]


def read_file(db, pid: str, fid: str) -> tuple[dict, bytes]:
    f = _file(db, pid, fid)
    return f, db.storage.from_(BUCKET).download(f["path"])


def delete_file(db, pid: str, fid: str) -> None:
    f = _file(db, pid, fid)
    db.table("vp_files").delete().eq("id", fid).execute()
    _remove_stored(db, [f["path"]])
