from fastapi import APIRouter, Depends, HTTPException

from app.deps import get_current_user, get_db
from app.schemas.customer import INDIAN_STATES, OUTSIDE_INDIA, CustomerIn
from app.services import address_lookup
from app.services.regions import guess_region

router = APIRouter(prefix="/api/v1/customers", tags=["customers"],
                   dependencies=[Depends(get_current_user)])


@router.get("")
def list_customers(search: str = "", db=Depends(get_db)):
    q = db.table("customers").select("*").order("company_name")
    if search:
        q = q.ilike("company_name", f"%{search}%")
    return q.execute().data


@router.get("/states")
def states():
    """Indian states and union territories, for the customer's region."""
    return [*INDIAN_STATES, OUTSIDE_INDIA]


@router.get("/address-lookup")
def address_lookup_route(q: str):
    """Addresses found on the web (OpenStreetMap) for a company name or address typed in."""
    return address_lookup.lookup(q)


def _key(name: str) -> str:
    return "".join(ch for ch in name.lower() if ch.isalnum())


def _row(body: CustomerIn) -> dict:
    """The row to save; an empty region is worked out from the GST number, else the address."""
    row = body.row()
    if not (row.get("state") or "").strip():
        row["state"] = guess_region(row.get("gst_no") or "", row.get("address") or "")
    return row


def _no_duplicate(db, body: CustomerIn, cid: str | None = None) -> None:
    """Refuse a company already in the list: same name (ignoring case, spaces and dots) or same GST no."""
    gst = _key(body.gst_no)
    for c in db.table("customers").select("id, company_name, gst_no").execute().data:
        if c["id"] == cid:
            continue
        if _key(c["company_name"]) == _key(body.company_name):
            raise HTTPException(409, f"{c['company_name']} is already in the customer list.")
        if gst and _key(c.get("gst_no") or "") == gst:
            raise HTTPException(409, f"GST no {body.gst_no.strip()} is already used by {c['company_name']}.")


@router.post("", status_code=201)
def create_customer(body: CustomerIn, db=Depends(get_db)):
    _no_duplicate(db, body)
    return db.table("customers").insert(_row(body)).execute().data[0]


@router.put("/{cid}")
def update_customer(cid: str, body: CustomerIn, db=Depends(get_db)):
    _no_duplicate(db, body, cid)
    rows = db.table("customers").update(_row(body)).eq("id", cid).execute().data
    if not rows:
        raise HTTPException(404, "Customer not found")
    return rows[0]


@router.delete("/{cid}", status_code=204)
def delete_customer(cid: str, db=Depends(get_db)):
    if db.table("quotes").select("id").eq("customer_id", cid).limit(1).execute().data:
        raise HTTPException(409, "Customer has quotations and cannot be deleted")
    if db.table("customer_pos").select("id").eq("customer_id", cid).limit(1).execute().data:
        raise HTTPException(409, "Customer has customer POs and cannot be deleted")
    db.table("customers").delete().eq("id", cid).execute()
