"""Bring old vendor POs into the system: read files into drafts, then save checked drafts as sent POs."""
from datetime import datetime, time, timezone

from fastapi import HTTPException

from app.deps import CurrentUser
from app.schemas.purchase_order import PoImportIn
from app.services import purchase_orders as pos
from app.services.po_reader import match_vendor, read_po
from app.services.quote_import import customer_key
from app.services.ref_no import IST
from app.services.vendor_import import credit_terms


def read_files(db, files: list[tuple[str, bytes]]) -> list[dict]:
    vendors = db.table("vendors").select("id, name, gstin, payment_terms").execute().data
    taken = {r["po_no"] for r in db.table("purchase_orders").select("po_no").execute().data}
    out = []
    for filename, content in files:
        try:
            draft = read_po(filename, content)
        except ValueError as e:
            out.append({"filename": filename, "draft": None, "error": str(e), "already_imported": False,
                        "vendor_id": None})
            continue
        draft["payment_terms"] = credit_terms(draft["payment_terms"]) if draft["payment_terms"] else ""
        out.append({"filename": filename, "draft": draft, "error": None, "already_imported": draft["po_no"] in taken,
                    "vendor_id": match_vendor(vendors, draft["vendor"])})
    return out


def _vendor_id(db, body: PoImportIn) -> str:
    if body.vendor_id:
        return body.vendor_id
    if body.new_vendor is None:
        raise HTTPException(422, "Pick the vendor, or add the one read from the file.")
    key = customer_key(body.new_vendor.name)
    same = next((v for v in db.table("vendors").select("id, name").execute().data
                 if customer_key(v["name"]) == key), None)
    return same["id"] if same else pos.create_vendor(db, body.new_vendor)["id"]


def save(db, body: PoImportIn, user: CurrentUser) -> dict:
    """Saved as Sent (it already went to the vendor), dated as printed, approved by the admin importing it."""
    if user.role != "admin":
        raise HTTPException(403, "Only an admin can import old POs, because they are saved as approved and sent.")
    if pos._taken(db, body.po_no):
        raise HTTPException(409, f"PO number {body.po_no} already exists")
    po_in = body.model_copy(update={"vendor_id": _vendor_id(db, body)})
    po = pos.create_po(db, po_in, user.id)
    when = datetime.combine(body.po_date, time(12, 0), IST).astimezone(timezone.utc).isoformat()
    db.table("purchase_orders").update({"status": "sent", "approved_by": user.id, "approved_at": when,
                                        "sent_at": when, "created_at": when}).eq("id", po["id"]).execute()
    return pos.fetch_po(db, po["id"])

