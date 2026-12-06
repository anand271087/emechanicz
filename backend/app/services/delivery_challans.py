"""Delivery challans: outward (ETS-DC-001/26-27) and inward (ETS-IN-001/26-27), items, returns, reference files."""
import re
import uuid
from datetime import date, datetime, timezone
from decimal import Decimal

from fastapi import HTTPException

from app.deps import CurrentUser
from app.schemas.delivery_challan import DeliveryChallanIn
from app.services.app_settings import get_setting, set_setting
from app.services.inventory import check_items, sync_dc
from app.services.customer_pos import MAX_FILE_BYTES, content_type_for, safe_name
from app.services.ref_no import financial_year, today_ist

BUCKET = "dc-files"
SELECT = "*, dc_items(*), dc_files(*), customers(id, company_name), vendors(id, name)"
PREFIX = {"outward": "DC", "inward": "IN"}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


# ---- numbering --------------------------------------------------------------------------------

def format_dc_no(direction: str, seq: int, fy: str) -> str:
    return f"ETS-{PREFIX[direction]}-{seq:03d}/{fy}"


def parse_dc_seq(dc_no: str, direction: str, fy: str) -> int | None:
    m = re.fullmatch(rf"ETS-{PREFIX[direction]}-(\d+)/{re.escape(fy)}", dc_no.strip(), re.IGNORECASE)
    return int(m.group(1)) if m else None


def _taken(db, dc_no: str, exclude_id: str | None = None) -> bool:
    rows = db.table("delivery_challans").select("id, dc_no").ilike("dc_no", dc_no).execute().data
    return any(r["id"] != exclude_id and r["dc_no"].lower() == dc_no.lower() for r in rows)


def suggest_dc_no(db, direction: str, on: date | None = None) -> str:
    state = get_setting(db, "dc_seq")
    fy = financial_year(on or today_ist())
    counter = state.get(direction, 0) if state.get("fy") == fy else 0
    used = db.table("delivery_challans").select("dc_no").eq("direction", direction).ilike("dc_no", f"%/{fy}").execute().data
    highest = max((s for r in used if (s := parse_dc_seq(r["dc_no"], direction, fy)) is not None), default=0)
    seq = max(counter, highest) + 1
    while _taken(db, format_dc_no(direction, seq, fy)):
        seq += 1
    return format_dc_no(direction, seq, fy)


def _advance(db, direction: str, dc_no: str, on: date) -> None:
    state = dict(get_setting(db, "dc_seq"))
    fy = financial_year(on)
    seq = parse_dc_seq(dc_no, direction, fy)
    if seq is None:
        return
    if state.get("fy") != fy:
        if fy < state.get("fy", ""):
            return
        state = {"fy": fy, "outward": 0, "inward": 0}
    if seq > state.get(direction, 0):
        state[direction] = seq
        set_setting(db, "dc_seq", state)


# ---- reading ----------------------------------------------------------------------------------

def _shape(row: dict) -> dict:
    items = sorted(row.pop("dc_items", None) or [], key=lambda i: i["sl_no"])
    files = sorted(row.pop("dc_files", None) or [], key=lambda f: f["idx"])
    total = sum((Decimal(str(i["qty"])) for i in items), Decimal(0))
    if row["dc_type"] != "returnable":
        return_status = ""
    elif row.get("returned_on"):
        return_status = "returned"
    elif row.get("expected_return_date") and row["expected_return_date"] < today_ist().isoformat():
        return_status = "overdue"
    else:
        return_status = "pending"
    return {**row, "items": items, "files": files, "total_qty": float(total), "return_status": return_status}


def fetch_dc(db, did: str) -> dict:
    rows = db.table("delivery_challans").select(SELECT).eq("id", did).execute().data
    if not rows:
        raise HTTPException(404, "Delivery challan not found")
    return _shape(rows[0])


def list_dcs(db, direction: str = "", search: str = "", dc_type: str = "", customer_id: str = "",
             return_status: str = "") -> list[dict]:
    q = db.table("delivery_challans").select(SELECT).order("created_at", desc=True)
    if direction:
        q = q.eq("direction", direction)
    if dc_type:
        q = q.eq("dc_type", dc_type)
    if customer_id:
        q = q.eq("customer_id", customer_id)
    out = []
    for row in q.limit(2000).execute().data:
        dc = _shape(row)
        if return_status and dc["return_status"] != return_status:
            continue
        if search:
            hay = " ".join([dc["dc_no"], dc["party_name"], dc.get("po_no", ""), dc.get("party_dc_no", ""),
                            dc.get("reference", ""), *(i["description"] for i in dc["items"])]).lower()
            if search.lower() not in hay:
                continue
        out.append(dc)
    return out


# ---- create / edit ----------------------------------------------------------------------------

def _row(db, body: DeliveryChallanIn) -> dict:
    customer_id = body.customer_id if body.party_type == "customer" else None
    vendor_id = body.vendor_id if body.party_type == "vendor" else None
    if customer_id and not db.table("customers").select("id").eq("id", customer_id).execute().data:
        raise HTTPException(422, "Customer not found")
    if vendor_id and not db.table("vendors").select("id").eq("id", vendor_id).execute().data:
        raise HTTPException(422, "Vendor not found")
    returnable = body.dc_type == "returnable"
    return {
        "direction": body.direction, "dc_no": body.dc_no, "dc_date": body.dc_date.isoformat(), "dc_type": body.dc_type,
        "party_type": body.party_type, "customer_id": customer_id or None, "vendor_id": vendor_id or None,
        "party_name": body.party_name, "party_address": body.party_address.strip(), "kind_attn": body.kind_attn.strip(),
        "party_phone": body.party_phone.strip(), "party_gstin": body.party_gstin.strip().upper(),
        "po_no": body.po_no.strip(), "party_dc_no": body.party_dc_no.strip(),
        "party_dc_date": body.party_dc_date.isoformat() if body.party_dc_date else None,
        "reference": body.reference.strip(), "vehicle_no": body.vehicle_no.strip().upper(),
        "expected_return_date": body.expected_return_date.isoformat() if returnable and body.expected_return_date else None,
        "remarks": body.remarks.strip(), "notes": body.notes.strip(),
    }


def _items(body: DeliveryChallanIn) -> list[dict]:
    return [{"sl_no": n, "description": it.description, "part_no": it.part_no.strip(), "qty": it.qty,
             "unit": it.unit.strip() or "Nos", "remarks": it.remarks.strip(), "stock_item_id": it.stock_item_id or None}
            for n, it in enumerate(body.items, start=1)]


def _conflict(db, body: DeliveryChallanIn) -> HTTPException:
    return HTTPException(409, detail={"message": f"DC number {body.dc_no} already exists",
                                      "suggested_dc_no": suggest_dc_no(db, body.direction, body.dc_date)})


def create_dc(db, body: DeliveryChallanIn, user_id: str) -> dict:
    row = _row(db, body)
    check_items(db, [it.stock_item_id for it in body.items])
    if _taken(db, body.dc_no):
        raise _conflict(db, body)
    try:
        dc = db.table("delivery_challans").insert({**row, "created_by": user_id}).execute().data[0]
    except Exception as e:  # unique violation from a concurrent insert
        if "23505" in str(e) or "duplicate key" in str(e):
            raise _conflict(db, body)
        raise
    db.table("dc_items").insert([{**it, "dc_id": dc["id"]} for it in _items(body)]).execute()
    _advance(db, body.direction, body.dc_no, body.dc_date)
    sync_dc(db, dc["id"])
    return fetch_dc(db, dc["id"])


def update_dc(db, did: str, body: DeliveryChallanIn) -> dict:
    old = fetch_dc(db, did)
    if body.direction != old["direction"]:
        raise HTTPException(422, "An outward challan can't become inward (or the other way). Make a new one.")
    row = _row(db, body)
    check_items(db, [it.stock_item_id for it in body.items])
    if _taken(db, body.dc_no, exclude_id=did):
        raise _conflict(db, body)
    if body.dc_type != "returnable":
        row["returned_on"] = None
    db.table("delivery_challans").update({**row, "updated_at": _now()}).eq("id", did).execute()
    db.table("dc_items").delete().eq("dc_id", did).execute()
    db.table("dc_items").insert([{**it, "dc_id": did} for it in _items(body)]).execute()
    _advance(db, body.direction, body.dc_no, body.dc_date)
    sync_dc(db, did)
    return fetch_dc(db, did)


def set_returned(db, did: str, returned_on: date | None) -> dict:
    dc = fetch_dc(db, did)
    if dc["dc_type"] != "returnable":
        raise HTTPException(409, "Only a returnable challan can be marked as returned.")
    db.table("delivery_challans").update({"returned_on": returned_on.isoformat() if returned_on else None,
                                          "updated_at": _now()}).eq("id", did).execute()
    sync_dc(db, did)
    return fetch_dc(db, did)


def delete_dc(db, did: str, user: CurrentUser) -> None:
    dc = fetch_dc(db, did)
    if user.role != "admin" and dc.get("created_by") != user.id:
        raise HTTPException(403, "Only the person who made this challan, or an admin, can delete it.")
    db.table("delivery_challans").delete().eq("id", did).execute()
    _remove(db, [f["path"] for f in dc["files"]])


def duplicate_dc(db, did: str, user_id: str) -> dict:
    src = fetch_dc(db, did)
    today = today_ist()
    body = DeliveryChallanIn(**{k: src.get(k) for k in DeliveryChallanIn.model_fields if k not in ("items", "dc_no", "dc_date")},
                             dc_no=suggest_dc_no(db, src["direction"], today), dc_date=today,
                             items=[{k: it.get(k) for k in ("description", "part_no", "qty", "unit", "remarks", "stock_item_id")} for it in src["items"]])
    return create_dc(db, body, user_id)


# ---- reference files (indexed 1, 2, 3…) -------------------------------------------------------

def _remove(db, paths: list[str]) -> None:
    if paths:
        try:
            db.storage.from_(BUCKET).remove(paths)
        except Exception:  # the record is gone; a leftover file in the private bucket harms nothing
            pass


def add_file(db, did: str, name: str, content: bytes, content_type: str | None, caption: str, user_id: str) -> dict:
    dc = fetch_dc(db, did)
    if not content:
        raise HTTPException(400, f"{name or 'The file'} is empty.")
    if len(content) > MAX_FILE_BYTES:
        raise HTTPException(413, f"{name} is larger than 25 MB.")
    clean = safe_name(name)
    ctype = content_type_for(clean, content_type)
    idx = max((f["idx"] for f in dc["files"]), default=0) + 1  # indexes stay fixed; a deleted one isn't reused
    path = f"{did}/{uuid.uuid4().hex}-{clean}"
    db.storage.from_(BUCKET).upload(path, content, {"content-type": ctype, "upsert": "false"})
    try:
        return db.table("dc_files").insert({"dc_id": did, "idx": idx, "name": clean, "path": path, "size": len(content),
                                            "content_type": ctype, "caption": caption.strip(),
                                            "uploaded_by": user_id}).execute().data[0]
    except Exception:
        _remove(db, [path])
        raise


def _file(db, did: str, fid: str) -> dict:
    rows = db.table("dc_files").select("*").eq("id", fid).eq("dc_id", did).execute().data
    if not rows:
        raise HTTPException(404, "File not found")
    return rows[0]


def read_file(db, did: str, fid: str) -> tuple[dict, bytes]:
    f = _file(db, did, fid)
    return f, db.storage.from_(BUCKET).download(f["path"])


def caption_file(db, did: str, fid: str, caption: str) -> dict:
    _file(db, did, fid)
    db.table("dc_files").update({"caption": caption.strip()}).eq("id", fid).execute()
    return fetch_dc(db, did)


def delete_file(db, did: str, fid: str) -> dict:
    f = _file(db, did, fid)
    db.table("dc_files").delete().eq("id", fid).execute()
    _remove(db, [f["path"]])
    return fetch_dc(db, did)
