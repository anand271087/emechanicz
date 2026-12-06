"""Purchase orders to vendors: numbering, totals, Draft → Approved → Sent, goods received and payments."""
import re
import uuid
from datetime import date, datetime, timezone
from decimal import ROUND_HALF_UP, Decimal

from fastapi import HTTPException

from app.deps import CurrentUser
from app.schemas.purchase_order import PaymentIn, PurchaseOrderIn, ReceiptIn, VendorIn
from app.services.amount_words import amount_in_words
from app.services.app_settings import get_setting, set_setting
from app.services.inventory import check_items, link_po_receipts
from app.services.ref_no import financial_year, today_ist

PAISA = Decimal("0.01")
PO_SELECT = ("*, vendors(*), quotes(id, ref_no), customers(id, company_name), customer_pos(id, po_no, project_name), "
             "po_items(*), po_receipts(*), po_payments(*), po_files(*), po_grns(*)")
FILE_BUCKET = "po-files"
EDITABLE = ("draft", "approved")


def _d(v) -> Decimal:
    return Decimal(str(v or 0))


def _money(v: Decimal) -> Decimal:
    return v.quantize(PAISA, rounding=ROUND_HALF_UP)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


# ---- numbering: ETS/PO/001/26-27, restarting each financial year -------------------------------

def format_po_no(prefix: str, seq: int, fy: str) -> str:
    return f"ETS/{prefix}/{seq:03d}/{fy}"


def parse_po_seq(po_no: str, prefix: str, fy: str) -> int | None:
    m = re.fullmatch(rf"ETS/{re.escape(prefix)}/(\d+)/{re.escape(fy)}", po_no.strip())
    return int(m.group(1)) if m else None


def _taken(db, po_no: str, exclude_id: str | None = None) -> bool:
    q = db.table("purchase_orders").select("id").eq("po_no", po_no)
    if exclude_id:
        q = q.neq("id", exclude_id)
    return bool(q.execute().data)


def suggest_po_no(db, on: date | None = None) -> str:
    state = get_setting(db, "po_seq")
    prefix, fy = state.get("prefix", "PO"), financial_year(on or today_ist())
    counter = state["seq"] if state.get("fy") == fy else 0
    used = db.table("purchase_orders").select("po_no").ilike("po_no", f"%/{fy}").execute().data
    highest = max((s for r in used if (s := parse_po_seq(r["po_no"], prefix, fy)) is not None), default=0)
    seq = max(counter, highest) + 1
    while _taken(db, format_po_no(prefix, seq, fy)):
        seq += 1
    return format_po_no(prefix, seq, fy)


def _advance(db, po_no: str, on: date) -> None:
    state = get_setting(db, "po_seq")
    prefix, fy = state.get("prefix", "PO"), financial_year(on)
    seq = parse_po_seq(po_no, prefix, fy)
    if seq is None:
        return
    same = state.get("fy") == fy
    if (same and seq > state["seq"]) or (not same and fy > state.get("fy", "")):
        set_setting(db, "po_seq", {"prefix": prefix, "fy": fy, "seq": seq})


# ---- reading ----------------------------------------------------------------------------------

def _summarize(po: dict) -> dict:
    """Add received qty per line, receipt and payment status, and the status to show."""
    items = sorted(po.pop("po_items", None) or [], key=lambda i: i["sl_no"])
    receipts = sorted(po.pop("po_receipts", None) or [], key=lambda r: (r["received_on"], r.get("created_at") or ""))
    payments = sorted(po.pop("po_payments", None) or [], key=lambda p: (p["paid_on"], p.get("created_at") or ""))
    all_files = sorted(po.pop("po_files", None) or [], key=lambda f: f.get("created_at") or "")
    files = [f for f in all_files if not f.get("grn_id")]  # the vendor quote etc.; DC scans sit with their entry
    grns = sorted(po.pop("po_grns", None) or [], key=lambda g: (g["received_on"], g.get("created_at") or ""))
    got: dict[str, Decimal] = {}
    for r in receipts:
        got[r["item_id"]] = got.get(r["item_id"], Decimal(0)) + _d(r["qty"])
    for it in items:
        it["received_qty"] = float(got.get(it["id"], Decimal(0)))
    names = {it["id"]: f"{it['sl_no']}. {it['description']}" for it in items}
    for r in receipts:
        r["item"] = names.get(r["item_id"], "")
    for g in grns:  # each delivery: what came (per line) and the DC / photos uploaded with it
        g["lines"] = [r for r in receipts if r.get("grn_id") == g["id"]]
        g["files"] = [f for f in all_files if f.get("grn_id") == g["id"]]
    if not got:
        receipt_status = "none"
    elif all(got.get(it["id"], Decimal(0)) >= _d(it["qty"]) for it in items):
        receipt_status = "full"
    else:
        receipt_status = "partial"
    paid = sum((_d(p["amount"]) for p in payments), Decimal(0))
    total = _d(po.get("grand_total"))
    payment_status = "unpaid" if paid == 0 else "paid" if paid >= total else "partial"
    if po["status"] == "cancelled":
        shown = "cancelled"
    elif receipt_status == "full":
        shown = "received"
    elif receipt_status == "partial":
        shown = "partly_received"
    else:
        shown = po["status"]
    return {**po, "items": items, "receipts": receipts, "payments": payments, "files": files, "grns": grns,
            "tax_lines": tax_lines(po),
            "receipt_status": receipt_status, "paid_total": float(paid), "balance": float(total - paid),
            "payment_status": payment_status, "display_status": shown}


def tax_lines(po: dict) -> list[dict]:
    """GST as printed: CGST + SGST (half each) within the state, IGST from another state."""
    pct, gst = _d(po.get("gst_percent")), _d(po.get("gst_amount"))
    if po.get("tax_split") == "igst":
        return [{"label": "IGST", "percent": float(pct), "amount": float(gst)}]
    half = _money(gst / 2)
    return [{"label": "CGST", "percent": float(pct / 2), "amount": float(half)},
            {"label": "SGST", "percent": float(pct / 2), "amount": float(gst - half)}]


def fetch_po(db, pid: str) -> dict:
    rows = db.table("purchase_orders").select(PO_SELECT).eq("id", pid).execute().data
    if not rows:
        raise HTTPException(404, "Purchase order not found")
    return _summarize(rows[0])


def list_pos(db, search: str = "", status: str = "", quote_id: str = "", customer_id: str = "",
             customer_po_id: str = "", project: str = "", customer_po_no: str = "") -> list[dict]:
    q = db.table("purchase_orders").select(PO_SELECT).order("created_at", desc=True)
    if quote_id:
        q = q.eq("quote_id", quote_id)
    if customer_id:
        q = q.eq("customer_id", customer_id)
    if customer_po_id:
        q = q.eq("customer_po_id", customer_po_id)
    out = []
    for row in q.limit(1000).execute().data:
        po = _summarize(row)
        if status and po["display_status"] != status:
            continue
        if project and _key(po.get("project_name", "")) != _key(project):
            continue
        if customer_po_no and _key(po.get("customer_po_no", "")) != _key(customer_po_no):
            continue
        if search:
            s = search.lower()
            hay = " ".join([po["po_no"], (po.get("vendors") or {}).get("name", ""), po.get("reference", ""),
                            (po.get("customers") or {}).get("company_name", ""), po.get("project_name", ""),
                            (po.get("customer_pos") or {}).get("po_no", ""), po.get("customer_po_no", ""),
                            *(i["description"] for i in po["items"])]).lower()
            if s not in hay:
                continue
        del po["receipts"], po["payments"], po["files"]
        out.append(po)
    return out


# ---- create / edit ----------------------------------------------------------------------------

def _totals(body: PurchaseOrderIn) -> tuple[list[dict], dict]:
    items, subtotal = [], Decimal(0)
    for n, it in enumerate(body.items, start=1):
        qty, price = _money(_d(it.qty)), _money(_d(it.unit_price))  # as printed, so qty × rate = amount
        total = _money(qty * price)
        subtotal += total
        items.append({**it.model_dump(), "sl_no": n, "part_no": it.part_no.strip(), "hsn": it.hsn.strip(),
                      "unit": it.unit.strip() or "Nos", "qty": float(qty), "unit_price": float(price),
                      "total": float(total)})
    if body.tax_split == "igst":
        gst = _money(subtotal * _d(body.gst_percent) / 100)
    else:  # CGST and SGST are each rounded, then added, so the two printed halves add up to the GST
        gst = _money(subtotal * _d(body.gst_percent) / 200) * 2
    grand = subtotal + gst
    return items, {"subtotal": float(subtotal), "gst_amount": float(gst), "grand_total": float(grand),
                   "amount_in_words": amount_in_words(grand, "INR")}


def _row(db, body: PurchaseOrderIn) -> dict:
    if not db.table("vendors").select("id").eq("id", body.vendor_id).execute().data:
        raise HTTPException(422, "Vendor not found")
    if body.quote_id and not db.table("quotes").select("id").eq("id", body.quote_id).execute().data:
        raise HTTPException(422, "Linked quotation not found")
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
    return {"po_no": body.po_no, "po_date": body.po_date.isoformat(), "vendor_id": body.vendor_id,
            "quote_id": body.quote_id or None, "customer_id": customer_id, "project_name": project,
            "customer_po_id": cpo_id, "customer_po_no": cpo_no, "location": body.location.strip(),
            "tax_split": body.tax_split,
            "payment_terms": body.payment_terms.strip(), "reference": body.reference.strip(),
            "delivery_address": body.delivery_address.strip(),
            "delivery_date": body.delivery_date.isoformat() if body.delivery_date else None,
            "gst_percent": body.gst_percent, "terms": body.terms, "notes": body.notes.strip()}


def _conflict(db, body: PurchaseOrderIn) -> HTTPException:
    return HTTPException(409, detail={"message": f"PO number {body.po_no} already exists",
                                      "suggested_po_no": suggest_po_no(db, body.po_date)})


def _replace_items(db, pid: str, items: list[dict]) -> None:
    db.table("po_items").delete().eq("po_id", pid).execute()
    db.table("po_items").insert([{**it, "po_id": pid} for it in items]).execute()


def create_po(db, body: PurchaseOrderIn, user_id: str) -> dict:
    row = _row(db, body)
    if _taken(db, body.po_no):
        raise _conflict(db, body)
    items, totals = _totals(body)
    try:
        po = db.table("purchase_orders").insert({**row, **totals, "status": "draft", "created_by": user_id}
                                                ).execute().data[0]
    except Exception as e:  # unique violation from a concurrent insert
        if "23505" in str(e) or "duplicate key" in str(e):
            raise _conflict(db, body)
        raise
    _replace_items(db, po["id"], items)
    _advance(db, body.po_no, body.po_date)
    return fetch_po(db, po["id"])


def update_po(db, pid: str, body: PurchaseOrderIn) -> dict:
    """Drafts and approved POs can change; an approved PO goes back to draft for re-approval."""
    po = fetch_po(db, pid)
    if po["status"] not in EDITABLE:
        raise HTTPException(409, "A sent or cancelled PO can't be changed. Duplicate it to make a new one.")
    if po["receipts"]:
        raise HTTPException(409, "Goods have been received against this PO, so its lines can't change.")
    row = _row(db, body)
    if _taken(db, body.po_no, exclude_id=pid):
        raise _conflict(db, body)
    items, totals = _totals(body)
    db.table("purchase_orders").update({**row, **totals, "status": "draft", "approved_by": None,
                                        "approved_at": None, "updated_at": _now()}).eq("id", pid).execute()
    _replace_items(db, pid, items)
    _advance(db, body.po_no, body.po_date)
    return fetch_po(db, pid)


def delete_po(db, pid: str) -> None:
    po = fetch_po(db, pid)
    if po["status"] != "draft" or po["receipts"] or po["payments"]:
        raise HTTPException(409, "Only draft POs with no receipts or payments can be deleted. Cancel it instead.")
    db.table("purchase_orders").delete().eq("id", pid).execute()
    _remove_stored(db, [f["path"] for f in po["files"]])


def preview_po(db, body: PurchaseOrderIn) -> dict:
    """The PO as it would print, from the form, without saving anything (shown as a draft)."""
    row = _row(db, body)
    items, totals = _totals(body)
    po = {**row, **totals, "id": "", "status": "draft",
          "po_items": [{**it, "id": f"preview-{it['sl_no']}"} for it in items]}
    po["vendors"] = db.table("vendors").select("*").eq("id", body.vendor_id).execute().data[0]
    return _summarize(po)


def duplicate_po(db, pid: str, user_id: str) -> dict:
    src = fetch_po(db, pid)
    today = today_ist()
    body = PurchaseOrderIn(
        po_no=suggest_po_no(db, today), po_date=today, vendor_id=src["vendor_id"], quote_id=src.get("quote_id"),
        customer_id=src.get("customer_id"), project_name=src.get("project_name", ""),
        customer_po_id=src.get("customer_po_id"), customer_po_no=src.get("customer_po_no") or "",
        location=src.get("location") or "", tax_split=src.get("tax_split") or "cgst_sgst",
        payment_terms=src.get("payment_terms", ""),
        reference=src.get("reference", ""), delivery_address=src.get("delivery_address", ""),
        gst_percent=src["gst_percent"], terms=src.get("terms") or [], notes=src.get("notes", ""),
        items=[{k: it[k] for k in ("description", "part_no", "hsn", "unit", "qty", "unit_price")}
               for it in src["items"]])
    return create_po(db, body, user_id)


# ---- purchases per customer -------------------------------------------------------------------

def _key(s: str) -> str:
    return " ".join((s or "").lower().split())


def purchase_summary(db) -> list[dict]:
    """Purchases (cancelled POs left out) per customer, split by project and customer PO; biggest first."""
    rows = db.table("purchase_orders").select(
        "id, status, subtotal, grand_total, customer_id, project_name, customer_po_id, customer_po_no, "
        "customers(id, company_name), "
        "customer_pos(id, po_no, project_name), po_payments(amount)").limit(5000).execute().data
    customers: dict[str, dict] = {}
    for r in rows:
        if r["status"] == "cancelled":
            continue
        cust = r.get("customers") or {}
        c = customers.setdefault(r.get("customer_id") or "", {
            "customer_id": r.get("customer_id"), "customer": cust.get("company_name") or "Not assigned",
            "po_count": 0, "subtotal": Decimal(0), "grand_total": Decimal(0), "paid": Decimal(0), "groups": {}})
        cpo = r.get("customer_pos") or {}
        project = r.get("project_name") or cpo.get("project_name") or ""
        cpo_no = cpo.get("po_no") or r.get("customer_po_no") or ""
        g = c["groups"].setdefault((r.get("customer_po_id") or _key(cpo_no), _key(project)), {
            "customer_po_id": r.get("customer_po_id"), "customer_po_no": cpo_no, "project": project,
            "po_count": 0, "subtotal": Decimal(0), "grand_total": Decimal(0), "paid": Decimal(0)})
        paid = sum((_d(p["amount"]) for p in r.get("po_payments") or []), Decimal(0))
        for t in (c, g):
            t["po_count"] += 1
            t["subtotal"] += _d(r["subtotal"])
            t["grand_total"] += _d(r["grand_total"])
            t["paid"] += paid

    def out(t: dict) -> dict:
        return {**t, "subtotal": float(t["subtotal"]), "grand_total": float(t["grand_total"]),
                "paid": float(t["paid"]), "balance": float(t["grand_total"] - t["paid"])}

    result = []
    for c in customers.values():
        groups = sorted(c.pop("groups").values(), key=lambda g: -g["subtotal"])
        result.append({**out(c), "groups": [out(g) for g in groups]})
    return sorted(result, key=lambda c: (c["customer_id"] is None, -c["subtotal"]))


# ---- workflow ---------------------------------------------------------------------------------

def approve(db, pid: str, admin: CurrentUser) -> dict:
    po = fetch_po(db, pid)
    if po["status"] != "draft":
        raise HTTPException(409, f"Only draft POs can be approved (this one is {po['status']}).")
    db.table("purchase_orders").update({"status": "approved", "approved_by": admin.id, "approved_at": _now()}
                                       ).eq("id", pid).execute()
    return fetch_po(db, pid)


def mark_sent(db, pid: str) -> dict:
    po = fetch_po(db, pid)
    if po["status"] not in ("approved", "sent"):
        raise HTTPException(409, "Only an approved PO can be sent to the vendor.")
    if po["status"] == "approved":
        db.table("purchase_orders").update({"status": "sent", "sent_at": _now()}).eq("id", pid).execute()
    return fetch_po(db, pid)


def cancel(db, pid: str) -> dict:
    po = fetch_po(db, pid)
    if po["status"] == "cancelled":
        raise HTTPException(409, "This PO is already cancelled.")
    db.table("purchase_orders").update({"status": "cancelled", "updated_at": _now()}).eq("id", pid).execute()
    return fetch_po(db, pid)


def _open_for_followup(po: dict, what: str) -> None:
    if po["status"] not in ("approved", "sent"):
        raise HTTPException(409, f"{what} can be recorded only on an approved or sent PO.")


def add_receipt(db, pid: str, body: ReceiptIn, user_id: str) -> dict:
    po = fetch_po(db, pid)
    _open_for_followup(po, "Goods received")
    items = {it["id"]: it for it in po["items"]}
    rows = []
    for line in body.lines:
        it = items.get(line.item_id)
        if it is None:
            raise HTTPException(422, "That line isn't on this PO.")
        pending = _d(it["qty"]) - _d(it["received_qty"])
        if _d(line.qty) > pending:
            raise HTTPException(422, f"Line {it['sl_no']}: only {float(pending):g} {it['unit']} still to receive.")
        rows.append({"po_id": pid, "item_id": line.item_id, "qty": line.qty,
                     "received_on": body.received_on.isoformat(), "note": body.note.strip(), "created_by": user_id})
    if len({r["item_id"] for r in rows}) != len(rows):
        raise HTTPException(422, "Each line can appear only once in a receipt.")
    check_items(db, [line.stock_item_id for line in body.lines])
    grn = db.table("po_grns").insert({"po_id": pid, "received_on": body.received_on.isoformat(),
                                      "dc_no": body.dc_no.strip(), "note": body.note.strip(), "created_by": user_id,
                                      "dc_date": body.dc_date.isoformat() if body.dc_date else None}).execute().data[0]
    saved = db.table("po_receipts").insert([{**r, "grn_id": grn["id"]} for r in rows]).execute().data
    link_po_receipts(db, po, saved, {line.item_id: line.stock_item_id for line in body.lines}, user_id)
    return {**fetch_po(db, pid), "grn_id": grn["id"]}


def delete_grn(db, pid: str, gid: str) -> dict:
    """Remove one goods-received entry: its quantities and its uploaded DC / photos."""
    po = fetch_po(db, pid)
    grn = next((g for g in po["grns"] if g["id"] == gid), None)
    if grn is None:
        raise HTTPException(404, "Goods received entry not found")
    db.table("po_grns").delete().eq("id", gid).execute()
    _remove_stored(db, [f["path"] for f in grn["files"]])
    return fetch_po(db, pid)


def delete_receipt(db, pid: str, rid: str) -> dict:
    po = fetch_po(db, pid)
    if not any(r["id"] == rid for r in po["receipts"]):
        raise HTTPException(404, "Receipt not found")
    db.table("po_receipts").delete().eq("id", rid).execute()
    return fetch_po(db, pid)


def add_payment(db, pid: str, body: PaymentIn, user_id: str) -> dict:
    po = fetch_po(db, pid)
    _open_for_followup(po, "Payments")
    if _d(body.amount) > _d(po["balance"]):
        raise HTTPException(422, f"That's more than the balance of ₹{po['balance']:,.2f}.")
    db.table("po_payments").insert({"po_id": pid, "paid_on": body.paid_on.isoformat(),
                                    "amount": float(_money(_d(body.amount))), "mode": body.mode.strip(),
                                    "reference": body.reference.strip(), "note": body.note.strip(),
                                    "created_by": user_id}).execute()
    return fetch_po(db, pid)


def delete_payment(db, pid: str, payment_id: str) -> dict:
    po = fetch_po(db, pid)
    if not any(p["id"] == payment_id for p in po["payments"]):
        raise HTTPException(404, "Payment not found")
    db.table("po_payments").delete().eq("id", payment_id).execute()
    return fetch_po(db, pid)


# ---- attached files (vendor quotation and others) ---------------------------------------------

def _remove_stored(db, paths: list[str]) -> None:
    if paths:
        try:
            db.storage.from_(FILE_BUCKET).remove(paths)
        except Exception:  # the record is gone; a leftover file in the private bucket harms nothing
            pass


def add_file(db, pid: str, name: str, content: bytes, content_type: str | None, user_id: str,
             grn_id: str | None = None) -> None:
    """Attach a file to the PO (vendor quote etc.) or, with grn_id, to one goods-received entry (its DC)."""
    from app.services.customer_pos import MAX_FILE_BYTES, content_type_for, safe_name

    po = fetch_po(db, pid)
    if grn_id and not any(g["id"] == grn_id for g in po["grns"]):
        raise HTTPException(404, "Goods received entry not found")
    if not content:
        raise HTTPException(400, f"{name or 'The file'} is empty.")
    if len(content) > MAX_FILE_BYTES:
        raise HTTPException(413, f"{name} is larger than 25 MB.")
    clean = safe_name(name)
    ctype = content_type_for(clean, content_type)
    path = f"{pid}/{uuid.uuid4().hex}-{clean}"
    db.storage.from_(FILE_BUCKET).upload(path, content, {"content-type": ctype, "upsert": "false"})
    try:
        db.table("po_files").insert({"po_id": pid, "name": clean, "path": path, "size": len(content),
                                     "content_type": ctype, "uploaded_by": user_id, "grn_id": grn_id}).execute()
    except Exception:
        _remove_stored(db, [path])
        raise


def _file(db, pid: str, fid: str) -> dict:
    rows = db.table("po_files").select("*").eq("id", fid).eq("po_id", pid).execute().data
    if not rows:
        raise HTTPException(404, "File not found")
    return rows[0]


def read_file(db, pid: str, fid: str) -> tuple[dict, bytes]:
    f = _file(db, pid, fid)
    return f, db.storage.from_(FILE_BUCKET).download(f["path"])


def delete_file(db, pid: str, fid: str) -> None:
    f = _file(db, pid, fid)
    db.table("po_files").delete().eq("id", fid).execute()
    _remove_stored(db, [f["path"]])


# ---- vendors ----------------------------------------------------------------------------------

def list_vendors(db, search: str = "") -> list[dict]:
    q = db.table("vendors").select("*").order("name")
    if search:
        q = q.ilike("name", f"%{search}%")
    return q.execute().data


def _same_name(db, name: str, exclude_id: str | None = None) -> bool:
    key = " ".join(name.lower().split())
    return any(" ".join(v["name"].lower().split()) == key and v["id"] != exclude_id
               for v in db.table("vendors").select("id, name").execute().data)


def create_vendor(db, body: VendorIn) -> dict:
    if _same_name(db, body.name):
        raise HTTPException(409, f'A vendor called "{body.name}" already exists')
    return db.table("vendors").insert(body.model_dump()).execute().data[0]


def update_vendor(db, vid: str, body: VendorIn) -> dict:
    if _same_name(db, body.name, exclude_id=vid):
        raise HTTPException(409, f'A vendor called "{body.name}" already exists')
    rows = db.table("vendors").update(body.model_dump()).eq("id", vid).execute().data
    if not rows:
        raise HTTPException(404, "Vendor not found")
    return rows[0]


def delete_vendor(db, vid: str) -> None:
    if db.table("purchase_orders").select("id").eq("vendor_id", vid).limit(1).execute().data:
        raise HTTPException(409, "This vendor has purchase orders and can't be deleted")
    if db.table("vendor_projects").select("id").eq("vendor_id", vid).limit(1).execute().data:
        raise HTTPException(409, "This vendor has vendor projects and can't be deleted")
    db.table("vendors").delete().eq("id", vid).execute()
