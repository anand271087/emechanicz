"""Quote persistence and ref-number sequencing."""
from datetime import date, datetime, timezone

from fastapi import HTTPException

from app.schemas.quote import BomRowIn, QuoteIn, QuoteItemIn
from app.services import item_descriptions, parts, users
from app.services.amount_words import amount_in_words
from app.services.app_settings import get_setting, set_setting
from app.services.quote_logic import compute_totals
from app.services.ref_no import enq_ref, enq_seq, financial_year, today_ist

QUOTE_SELECT = "*, customers(*), quote_items(*), quote_bom(*)"


def _ref_taken(db, ref_no: str, exclude_id: str | None = None) -> bool:
    q = db.table("quotes").select("id").eq("ref_no", ref_no)
    if exclude_id:
        q = q.neq("id", exclude_id)
    return bool(q.execute().data)


# Enquiries and quotations share one number series, ETS/ENQ/0001/26-27: a quotation takes its enquiry's number,
# and a quotation made straight away gives its number to the enquiry made for it. `quote_seq` (prefix ENQ) holds the
# last number an admin says was used; older settings with another prefix are ignored.
def _used_numbers(db, fy: str) -> set[int]:
    refs = [r["ref_no"] for r in db.table("quotes").select("ref_no").ilike("ref_no", f"%/{fy}").execute().data]
    refs += [r["enq_no"] for r in db.table("pursuits").select("enq_no").execute().data]
    return {s for r in refs if (s := enq_seq(r, fy)) is not None}


def suggest_ref(db, on: date | None = None) -> str:
    """Next free number of the shared enquiry / quotation series for the financial year of `on` (default: today)."""
    state = get_setting(db, "quote_seq")
    fy = financial_year(on or today_ist())
    counter = state["seq"] if state.get("prefix") == "ENQ" and state.get("fy") == fy else 0
    used = _used_numbers(db, fy)
    seq = max(counter, max(used, default=0)) + 1
    while seq in used or _ref_taken(db, enq_ref(seq, fy)):
        seq += 1
    return enq_ref(seq, fy)


def _advance_sequence(db, ref_no: str, quote_date: date) -> None:
    """Move the counter past ref_no; never rewind it to an older financial year."""
    state = get_setting(db, "quote_seq")
    fy = financial_year(quote_date)
    seq = enq_seq(ref_no, fy)
    if seq is None:
        return
    same = state.get("prefix") == "ENQ" and state.get("fy") == fy
    if (same and seq > state["seq"]) or (not same and fy >= state.get("fy", "")):
        set_setting(db, "quote_seq", {"prefix": "ENQ", "fy": fy, "seq": seq})


def fetch_quote(db, qid: str) -> dict:
    rows = db.table("quotes").select(QUOTE_SELECT).eq("id", qid).execute().data
    if not rows:
        raise HTTPException(404, "Quote not found")
    quote = rows[0]
    quote["quote_items"].sort(key=lambda i: i["sl_no"])
    quote["bom"] = sorted(quote.pop("quote_bom", None) or [], key=lambda r: r["sl_no"])
    quote["bom_total"] = round(sum(r["total"] or 0 for r in quote["bom"]), 2)
    return quote


def list_quotes(db, search: str = "", status: str = "") -> list[dict]:
    q = db.table("quotes").select("*, customers(company_name)").order("created_at", desc=True)
    if status:
        q = q.eq("status", status)
    rows = q.limit(500).execute().data
    names = users.directory(db)
    for r in rows:
        r["created_by_name"] = users.creator_name(names, r.get("created_by"))
    if search:
        s = search.lower()
        rows = [r for r in rows if s in r["ref_no"].lower()
                or s in ((r.get("customers") or {}).get("company_name") or "").lower()]
    return rows


def _row(body: QuoteIn, subtotal) -> dict:
    return {
        "ref_no": body.ref_no, "customer_id": body.customer_id, "kind_attn": body.kind_attn,
        "quote_date": body.quote_date.isoformat(), "issue_status": body.issue_status,
        "intro": body.intro, "terms": body.terms, "subtotal": float(subtotal),
        "amount_in_words": amount_in_words(subtotal, body.currency),
        "format": body.format, "currency": body.currency, "details": body.details.model_dump(),
        "show_bom": body.show_bom,
    }


def _check_customer(db, customer_id: str) -> None:
    if not db.table("customers").select("id").eq("id", customer_id).execute().data:
        raise HTTPException(422, "Customer not found")


def _replace_items(db, qid: str, items: list[dict]) -> None:
    db.table("quote_items").delete().eq("quote_id", qid).execute()
    if items:
        db.table("quote_items").insert([{**it, "quote_id": qid} for it in items]).execute()


ITEM_TEXT = ("description", "ets_part_no", "material_part_no", "category")
ITEM_FIELDS = ("sl_no", "qty", "unit_price", "group_id") + ITEM_TEXT
BOM_FIELDS = ("sl_no", "ets_part_no", "description", "material_part_no", "qty", "unit_price", "category")


def _bom_rows(body: QuoteIn) -> list[dict]:
    """BOM rows to store, numbered 1..n, blank rows dropped, totals worked out."""
    rows = []
    for row in (r for r in body.bom if not r.blank):
        d = {k: (v.strip() if isinstance(v, str) else v) for k, v in row.model_dump().items()}
        d["sl_no"] = len(rows) + 1
        d["total"] = round(row.qty * row.unit_price, 2) if row.qty is not None and row.unit_price is not None else None
        rows.append(d)
    return rows


def _replace_bom(db, qid: str, body: QuoteIn) -> None:
    rows = _bom_rows(body)
    db.table("quote_bom").delete().eq("quote_id", qid).execute()
    if rows:
        db.table("quote_bom").insert([{**r, "quote_id": qid} for r in rows]).execute()
    parts.record(db, rows)


def _conflict(db, body: QuoteIn):
    return HTTPException(409, detail={"message": f"Ref no {body.ref_no} already exists",
                                      "suggested_ref": suggest_ref(db, body.quote_date)})


def create_quote(db, body: QuoteIn, user_id: str, created_at: str | None = None, status: str = "draft") -> dict:
    _check_customer(db, body.customer_id)
    if _ref_taken(db, body.ref_no):
        raise _conflict(db, body)
    items, subtotal = compute_totals(body.items)
    row = {**_row(body, subtotal), "status": status, "created_by": user_id}
    if created_at:
        row["created_at"] = row["updated_at"] = created_at
    try:
        quote = db.table("quotes").insert(row).execute().data[0]
    except Exception as e:  # unique violation from a concurrent insert
        if "23505" in str(e) or "duplicate key" in str(e):
            raise _conflict(db, body)
        raise
    _replace_items(db, quote["id"], items)
    _replace_bom(db, quote["id"], body)
    _advance_sequence(db, body.ref_no, body.quote_date)
    item_descriptions.record(db, [i.description for i in body.items])
    return fetch_quote(db, quote["id"])


def update_quote(db, qid: str, body: QuoteIn) -> dict:
    fetch_quote(db, qid)
    _check_customer(db, body.customer_id)
    if _ref_taken(db, body.ref_no, exclude_id=qid):
        raise _conflict(db, body)
    items, subtotal = compute_totals(body.items)
    db.table("quotes").update({**_row(body, subtotal),
                               "updated_at": datetime.now(timezone.utc).isoformat()}
                              ).eq("id", qid).execute()
    _replace_items(db, qid, items)
    _replace_bom(db, qid, body)
    _advance_sequence(db, body.ref_no, body.quote_date)
    item_descriptions.record(db, [i.description for i in body.items])
    return fetch_quote(db, qid)


def duplicate_quote(db, qid: str, user_id: str) -> dict:
    src = fetch_quote(db, qid)
    today = today_ist()
    body = QuoteIn(
        ref_no=suggest_ref(db, today), customer_id=src["customer_id"], kind_attn=src.get("kind_attn", ""),
        quote_date=today, issue_status="1.1", intro=src.get("intro", ""),
        terms=src["terms"], format=src.get("format") or "standard", currency=src.get("currency") or "INR",
        details=src.get("details") or {}, show_bom=bool(src.get("show_bom")),
        items=[QuoteItemIn(**{k: i.get(k) or ("" if k in ITEM_TEXT else None) for k in ITEM_FIELDS})
               for i in src["quote_items"]],
        bom=[BomRowIn(**{k: r.get(k) for k in BOM_FIELDS}) for r in src.get("bom", [])],
    )
    copy = create_quote(db, body, user_id)
    from app.services.pricing import copy_pricing  # pricing imports this module
    copy_pricing(db, qid, copy["id"], user_id)
    return copy


def delete_quote(db, qid: str) -> None:
    fetch_quote(db, qid)
    db.table("quotes").delete().eq("id", qid).execute()


def remember_descriptions(db, quote: dict) -> None:
    """Make sure a quote's descriptions are in the suggestion list (e.g. quotes saved before it existed)."""
    item_descriptions.record(db, [i["description"] for i in quote.get("quote_items", [])], touch=False)


def mark_sent(db, qid: str) -> None:
    db.table("quotes").update({"status": "sent"}).eq("id", qid).execute()
