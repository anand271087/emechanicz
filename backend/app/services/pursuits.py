"""Pursuit (presales, "New Requirement"): customer enquiries taken from the enquiry through requirement
gathering to the quotation.

Steps are stored per enquiry as {key: {status, on, by, note}}; a missing key is pending. Quotation generated
also completes itself once the linked quotation is sent. Lost / not pursued is set from the Status field; the
older won / outcome endpoint stays (a won enquiry with a PO number becomes a customer PO).
"""
import re
import uuid
from datetime import date, datetime, timezone

from fastapi import HTTPException

from app.deps import CurrentUser
from app.schemas.pursuit import ChecklistIn, HandlersIn, OutcomeIn, StatusIn, PursuitIn, PursuitNoteIn, RequirementsIn, StepIn
from app.services.app_settings import get_setting, set_setting
from app.services.customer_pos import content_type_for, safe_name
from app.services.leave import my_person
from app.services.ref_no import enq_seq, financial_year, today_ist
from app.services import pursuit_checklist as rq
from app.services.regions import guess_region
from app.services.users import directory

BUCKET = "pursuit-files"
MAX_FILE_BYTES = 50 * 1024 * 1024
FILE_KINDS = ("requirement", "drawing", "bom", "other")
SELECT = ("*, customers(id, company_name, state), quotes(id, ref_no, status, quote_date, subtotal, currency), "
          "customer_pos(id, po_no, po_date), pursuit_notes(*), pursuit_files(*)")

# (key, name, optional): the order a pursuit goes through.
STEPS = [
    ("enquiry", "Enquiry received", False),
    ("requirements", "Requirements gathered", False),
    ("quote", "Quotation generated", False),
]
STEP_KEYS = [k for k, _, _ in STEPS]
MANUAL = {"requirements", "quote"}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def my_name(db, user: CurrentUser) -> str:
    person = my_person(db, user)
    if person:
        return person["name"]
    return directory(db).get(user.id) or (user.email.split("@")[0] if user.email else "Team member")


def handlers(db) -> list[str]:
    """Extra names for "Handled from ETS" (admin-edited; empty until migration 035 is applied)."""
    rows = db.table("app_settings").select("value").eq("key", "pursuit_handlers").execute().data
    return list(rows[0]["value"] or []) if rows else []


def save_handlers(db, body: HandlersIn) -> list[str]:
    if db.table("app_settings").select("key").eq("key", "pursuit_handlers").execute().data:
        set_setting(db, "pursuit_handlers", body.names)
    else:
        db.table("app_settings").insert({"key": "pursuit_handlers", "value": body.names}).execute()
    return body.names


def checklist(db) -> dict:
    """{fixture | ate | custom: [question, ...]} (see pursuit_checklist.py)."""
    return rq.normalise(get_setting(db, "pursuit_checklist"))


def save_checklist(db, body: ChecklistIn) -> dict:
    value = {g: [q.model_dump() for q in qs] for g, qs in body.groups.items()}
    set_setting(db, "pursuit_checklist", value)
    return rq.normalise(value)


def _next_no(db, today: date) -> str:
    """Next number of the series enquiries share with quotations (ETS/ENQ/0001/26-27)."""
    from app.services.quotes import suggest_ref

    return suggest_ref(db, today)


def _has_sheet(db, quote_id: str | None) -> bool:
    return bool(quote_id and db.table("quote_pricing").select("quote_id").eq("quote_id", quote_id).execute().data)


def _steps(row: dict, sheet: bool) -> list[dict]:
    """Every step with its status: done / skipped / pending, the automatic ones filled in from links."""
    saved = row.get("steps") or {}
    quote = row.get("quotes") or {}
    out = []
    for key, name, optional in STEPS:
        s = dict(saved.get(key) or {})
        auto = None
        if key == "quote" and quote.get("status") == "sent" and not s:
            auto = {"status": "done", "on": quote.get("quote_date"), "note": f"{quote.get('ref_no')} sent"}
        if auto:
            s = {**auto, "auto": True}
        out.append({"key": key, "name": name, "optional": optional, "status": s.get("status", "pending"),
                    "on": s.get("on"), "by": s.get("by", ""), "note": s.get("note", ""), "auto": bool(s.get("auto"))})
    return out


def _shape(row: dict, today: date, sheet: bool) -> dict:
    notes = sorted(row.pop("pursuit_notes", None) or [], key=lambda n: (n["noted_on"], n.get("created_at") or ""),
                   reverse=True)
    files = sorted(row.pop("pursuit_files", None) or [], key=lambda f: f.get("created_at") or "")
    steps = _steps(row, sheet)
    current = None
    if row["status"] == "open":
        current = next((s["key"] for s in steps if s["status"] == "pending"), None)
    next_on = notes[0].get("next_on") if notes else None
    due = date.fromisoformat(row["quote_due_on"]) if row.get("quote_due_on") else None
    quote_done = next(s for s in steps if s["key"] == "quote")["status"] == "done"
    is_open = row["status"] == "open"
    return {**row, "notes": notes, "files": files, "steps": steps, "current_step": current, "has_cost_sheet": sheet,
            "done_count": sum(s["status"] != "pending" for s in steps),
            # Questions still unanswered: shown in red to ask the customer once requirements are marked gathered.
            "missing_answers": sum(1 for r in row.get("requirements") or [] if not (r.get("a") or "").strip()),
            "next_follow_up": next_on,
            "follow_up_due": bool(is_open and next_on and date.fromisoformat(next_on) <= today),
            "quote_overdue": bool(is_open and due and not quote_done and due < today),
            "party": (row.get("customers") or {}).get("company_name") or row.get("prospect_name", "")}


def fetch(db, pid: str) -> dict:
    rows = db.table("pursuits").select(SELECT).eq("id", pid).execute().data
    if not rows:
        raise HTTPException(404, "Enquiry not found")
    return _shape(rows[0], today_ist(), _has_sheet(db, rows[0].get("quote_id")))


def list_pursuits(db, status: str = "open", search: str = "", step: str = "", kind: str = "") -> list[dict]:
    q = db.table("pursuits").select(SELECT).order("received_on", desc=True)
    if status and status != "all":
        q = q.eq("status", status)
    rows = q.limit(2000).execute().data
    quote_ids = [r["quote_id"] for r in rows if r.get("quote_id")]
    sheets = {r["quote_id"] for r in db.table("quote_pricing").select("quote_id").in_("quote_id", quote_ids).execute().data} \
        if quote_ids else set()
    today = today_ist()
    out = []
    for row in rows:
        p = _shape(row, today, row.get("quote_id") in sheets)
        if step and p["current_step"] != step:
            continue
        if kind and p.get("enquiry_type", "") != kind:
            continue
        if search:
            hay = " ".join([p["enq_no"], p["title"], p["party"], p["contact_name"], p["owner_name"], p["description"],
                            (p.get("quotes") or {}).get("ref_no", "")]).lower()
            if not all(w in hay for w in search.lower().split()):
                continue
        p["latest_note"] = p["notes"][0] if p["notes"] else None
        p["file_count"] = len(p["files"])
        del p["notes"], p["files"], p["requirements"]
        out.append(p)
    return out


def options(db, user: CurrentUser | None = None) -> dict:
    customers = db.table("customers").select("id, company_name, contact_person, phone, email, contacts, state, address, gst_no") \
        .order("company_name").execute().data
    quotes = db.table("quotes").select("id, ref_no, status, quote_date, subtotal, currency, customer_id, customers(company_name)") \
        .order("created_at", desc=True).limit(300).execute().data
    return {"customers": customers,
            "quotes": [{"id": q["id"], "ref_no": q["ref_no"], "status": q["status"], "quote_date": q["quote_date"],
                        "subtotal": q["subtotal"], "currency": q.get("currency", "INR"), "customer_id": q["customer_id"],
                        "customer": (q.get("customers") or {}).get("company_name", "")} for q in quotes],
            "steps": [{"key": k, "name": n, "optional": o} for k, n, o in STEPS],
            "checklist": checklist(db),
            # names for "Handled from ETS": everyone working here (People list)
            "people": (names := _handler_names(db)),
            "handlers": handlers(db),
            "me": me if user and (me := my_name(db, user)) in names else ""}


def _handler_names(db) -> list[str]:
    """Everyone working here (People list) plus the admin's extra names, A to Z."""
    names = {r["name"].strip() for r in db.table("people").select("name, active").execute().data
             if r.get("active", True) and (r.get("name") or "").strip()}
    seen = {n.lower() for n in names}
    names |= {n for n in handlers(db) if n.lower() not in seen}
    return sorted(names, key=str.lower)


def _row(db, body: PursuitIn) -> dict:
    customer_id = body.customer_id or None
    region = body.region
    if customer_id:
        found = db.table("customers").select("id, state, gst_no, address").eq("id", customer_id).execute().data
        if not found:
            raise HTTPException(422, "Customer not found")
        c = found[0]  # a customer's saved region always wins; else what was picked; else from its GST no / address
        region = (c.get("state") or "").strip() or region or guess_region(c.get("gst_no") or "", c.get("address") or "")
    if not customer_id and not body.prospect_name.strip():
        raise HTTPException(422, "Pick the customer, or type the company name if they are new.")
    if body.quote_due_on and body.quote_due_on < body.received_on:
        raise HTTPException(422, "The quote due date is before the enquiry date.")
    return {"title": body.title, "customer_id": customer_id,
            "prospect_name": "" if customer_id else body.prospect_name.strip(),
            "contact_name": body.contact_name.strip(), "contact_phone": body.contact_phone.strip(),
            "contact_email": body.contact_email.strip(), "address": body.address.strip(), "region": region, "source": body.source, "enquiry_type": body.enquiry_type,
            "received_on": body.received_on.isoformat(),
            "quote_due_on": body.quote_due_on.isoformat() if body.quote_due_on else None,
            "owner_name": body.owner_name.strip(), "est_value": body.est_value, "currency": body.currency,
            "description": body.description.strip()}


def _ckey(name: str) -> str:
    return "".join(ch for ch in (name or "").lower() if ch.isalnum())


def _sync_customer(db, row: dict) -> dict:
    """Put what was typed on the enquiry into the Customer list.

    A typed company becomes a customer (or is matched to one with the same name). The customer gets the
    enquiry's address and region if it has none, and the contact person (with phone and email) if not
    listed yet; a listed person gets a missing phone or email filled. Saved details are never overwritten.
    """
    if not row.get("customer_id") and row.get("prospect_name"):
        found = next((c for c in db.table("customers").select("id, company_name").execute().data
                      if _ckey(c["company_name"]) == _ckey(row["prospect_name"])), None)
        if not found:
            found = db.table("customers").insert({"company_name": row["prospect_name"], "address": "", "state": "",
                                                  "contacts": [], "contact_person": "", "phone": "", "email": "",
                                                  "gst_no": ""}).execute().data[0]
        row = {**row, "customer_id": found["id"], "prospect_name": ""}
    if not row.get("customer_id"):
        return row
    c = db.table("customers").select("*").eq("id", row["customer_id"]).execute().data[0]
    patch: dict = {}
    if row.get("address") and not (c.get("address") or "").strip():
        patch["address"] = row["address"]
    if row.get("region") and not (c.get("state") or "").strip():
        patch["state"] = row["region"]
    people = [dict(x) for x in (c.get("contacts") or [])]
    if not people and (c.get("contact_person") or c.get("phone") or c.get("email")):
        people = [{"name": c.get("contact_person", ""), "designation": "", "phone": c.get("phone", ""),
                   "email": c.get("email", "")}]
    name, phone, email = row.get("contact_name", ""), row.get("contact_phone", ""), row.get("contact_email", "")
    if name:
        known = next((x for x in people if " ".join(x.get("name", "").lower().split()) == " ".join(name.lower().split())), None)
        if known is None:
            people.append({"name": name, "designation": "", "phone": phone, "email": email})
        else:
            known["phone"] = known.get("phone") or phone
            known["email"] = known.get("email") or email
        if people != (c.get("contacts") or []):
            patch["contacts"] = people
            first = people[0]
            patch.update(contact_person=first.get("name", ""), phone=first.get("phone", ""), email=first.get("email", ""))
    if patch:
        db.table("customers").update(patch).eq("id", c["id"]).execute()
    return row


def _status_change(old: str, body: PursuitIn, today: date) -> dict:
    """Columns for a status picked on the form (Won only comes from recording the outcome)."""
    new = "open" if body.status == "given" else body.status
    if not new or new == old:
        if new in ("lost", "dropped") and body.outcome_note.strip():
            return {"outcome_note": body.outcome_note.strip()}
        return {}
    if old == "won":
        raise HTTPException(422, "This enquiry is won. Reopen it from its page before changing the status.")
    if new == "open":
        return {"status": "open", "closed_on": None, "outcome_note": ""}
    if not body.outcome_note.strip():
        raise HTTPException(422, "Write why it was lost." if new == "lost" else "Write why we are not pursuing it.")
    return {"status": new, "closed_on": today.isoformat(), "outcome_note": body.outcome_note.strip()}


def _quote_given(db, pid: str, status: str | None, user: CurrentUser) -> None:
    """Status "Quotation given" marks the quotation step done; "Quotation in progress" (open) undoes a step
    marked by hand. A quotation marked sent keeps it given."""
    if status not in ("open", "given"):
        return
    steps = _raw_steps(db, pid)
    if status == "given" and not steps.get("quote"):
        steps["quote"] = {"status": "done", "on": today_ist().isoformat(), "by": my_name(db, user), "note": "Status set to Quotation given"}
        _save_steps(db, pid, steps)
    elif status == "open" and steps.pop("quote", None) is not None:
        _save_steps(db, pid, steps)


def _ensure_quote(db, pid: str, user_id: str) -> None:
    """An open enquiry ("Quotation in progress") for a saved customer gets a draft quotation in Quotations."""
    from app.schemas.quote import QuoteIn, QuoteItemIn
    from app.services import quotes

    p = db.table("pursuits").select("*").eq("id", pid).execute().data[0]
    if p["status"] != "open" or p.get("quote_id") or not p.get("customer_id"):
        return
    today = today_ist()
    title = (p.get("title") or "").strip()
    # The quotation takes the enquiry's number when it is free (else the next one).
    same = p["enq_no"] if enq_seq(p["enq_no"], financial_year(today)) is not None and not quotes._ref_taken(db, p["enq_no"]) else ""
    body = QuoteIn(
        ref_no=same or quotes.suggest_ref(db, today), customer_id=p["customer_id"], kind_attn=p.get("contact_name") or "",
        quote_date=today, intro=get_setting(db, "default_intro") or "", terms=list(get_setting(db, "default_terms") or []),
        currency=p.get("currency") or "INR",
        items=[QuoteItemIn(sl_no=1, description=title)] if title else [],
    )
    q = quotes.create_quote(db, body, user_id)
    db.table("pursuits").update({"quote_id": q["id"], "updated_at": _now()}).eq("id", pid).execute()


def create(db, body: PursuitIn, user: CurrentUser) -> dict:
    today = today_ist()
    name = my_name(db, user)
    row = _sync_customer(db, _row(db, body))
    row["owner_name"] = row["owner_name"] or (name if name in _handler_names(db) else "")
    row = db.table("pursuits").insert({
        **row, "enq_no": _next_no(db, today), "created_by": user.id, "status": "open", "outcome_note": "",
        "closed_on": None, "quote_id": None, "customer_po_id": None, **_status_change("open", body, today),
        "requirements": rq.seed(checklist(db)[rq.group_of(body.enquiry_type)]),
        "steps": {"enquiry": {"status": "done", "on": body.received_on.isoformat(), "by": name}},
    }).execute().data[0]
    _ensure_quote(db, row["id"], user.id)
    _quote_given(db, row["id"], body.status, user)
    return fetch(db, row["id"])


def stepOf(p: dict, key: str) -> str:
    return next((s["status"] for s in p.get("steps") or [] if s["key"] == key), "pending")


def update(db, pid: str, body: PursuitIn, user: CurrentUser) -> dict:
    p = fetch(db, pid)
    change = _status_change(p["status"], body, today_ist())
    # A different kind of work gets that kind's questions, while none is answered yet.
    if (body.enquiry_type != (p.get("enquiry_type") or "") and stepOf(p, "requirements") != "done"
            and not any((r.get("a") or "").strip() for r in p.get("requirements") or [])):
        change["requirements"] = rq.seed(checklist(db)[rq.group_of(body.enquiry_type)])
    db.table("pursuits").update({**_sync_customer(db, _row(db, body)), **change, "updated_at": _now()}).eq("id", pid).execute()
    _ensure_quote(db, pid, user.id)
    _quote_given(db, pid, body.status, user)
    return fetch(db, pid)


def set_status(db, pid: str, body: StatusIn, user: CurrentUser) -> dict:
    """Quick change from the list: same rules as the form's Status field."""
    p = fetch(db, pid)
    quote = next(s for s in p["steps"] if s["key"] == "quote")
    if body.status == "open" and quote["auto"]:
        raise HTTPException(422, "The linked quotation is marked sent, so this enquiry stays Quotation given.")
    change = _status_change(p["status"], body, today_ist())
    db.table("pursuits").update({**change, "updated_at": _now()}).eq("id", pid).execute()
    _ensure_quote(db, pid, user.id)
    _quote_given(db, pid, body.status, user)
    return fetch(db, pid)


def _can_delete(p: dict, user: CurrentUser) -> bool:
    return user.role == "admin" or p.get("created_by") == user.id


def delete(db, pid: str, user: CurrentUser) -> None:
    p = fetch(db, pid)
    if not _can_delete(p, user):
        raise HTTPException(403, "Only the person who added this enquiry or an admin can delete it.")
    db.table("pursuits").delete().eq("id", pid).execute()
    _remove_stored(db, [f["path"] for f in p["files"]])


def _save_steps(db, pid: str, steps: dict, **extra) -> None:
    db.table("pursuits").update({"steps": steps, "updated_at": _now(), **extra}).eq("id", pid).execute()


def _raw_steps(db, pid: str) -> dict:
    return dict(db.table("pursuits").select("steps").eq("id", pid).execute().data[0].get("steps") or {})


def save_requirements(db, pid: str, body: RequirementsIn, user: CurrentUser) -> dict:
    p = fetch(db, pid)
    items = [{**i.model_dump(), "q": i.q.strip(), "a": i.a.strip()} for i in body.items if i.q.strip()]
    steps = _raw_steps(db, pid)
    if body.done:
        if not any(i["a"] for i in items):
            raise HTTPException(422, "Answer at least one question before marking requirements gathered.")
        steps["requirements"] = {"status": "done", "on": today_ist().isoformat(), "by": my_name(db, user)}
    db.table("pursuits").update({"requirements": items, "steps": steps, "updated_at": _now()}).eq("id", p["id"]).execute()
    return fetch(db, pid)


def set_step(db, pid: str, key: str, body: StepIn, user: CurrentUser) -> dict:
    p = fetch(db, pid)
    if key not in MANUAL:
        raise HTTPException(422, "That step is filled in by itself.")
    if p["status"] != "open":
        raise HTTPException(422, "This enquiry is closed. Set its status back to Quotation in progress first.")
    if body.action == "skip":
        raise HTTPException(422, "This step can't be skipped.")
    steps = _raw_steps(db, pid)
    if body.action == "reopen":
        steps.pop(key, None)
    else:
        steps[key] = {"status": "done", "on": today_ist().isoformat(), "by": my_name(db, user), "note": body.note.strip()}
    _save_steps(db, pid, steps)
    return fetch(db, pid)


# Words in a quotation's title / items that tell what kind of work it is, checked in this order.
_TYPE_WORDS = [("ict", "ict_fixture"), ("toggle", "toggle_fixture"), ("functional", "functional_fixture"),
               ("fixture", "functional_fixture"), ("jig", "functional_fixture"), ("ate", "ate_with_program"),
               ("program", "program_development"), ("software", "program_development"), ("rack", "custom_rack"),
               ("rework", "rework")]


def _type_from_text(text: str) -> str:
    words = set(re.findall(r"[a-z]+", text.lower()))
    return next((t for w, t in _TYPE_WORDS if w in words), "other")


def _quote_answers(q: dict) -> dict[str, str]:
    """Requirement answers a quotation already gives, by question key (only what it states plainly)."""
    items = [i for i in q.get("quote_items") or [] if (i.get("description") or "").strip()]
    title = ((q.get("details") or {}).get("project_title") or "").strip() or (items[0]["description"].strip() if items else "")
    qty = sum(float(i["qty"]) for i in items if i.get("qty"))
    count = f"{qty:g} nos (as quoted)" if qty else ""
    bom = q.get("bom") or []
    spec = f"BOM in quotation {q['ref_no']} ({len(bom)} parts)" if bom else ""
    return {"dut": title, "what": title, "fixtures": count, "stations": count, "size": count, "spec": spec}


def _fill(reqs: list[dict], answers: dict[str, str]) -> tuple[list[dict], bool]:
    """Fills only empty answers; what someone typed is never replaced."""
    out, changed = [], False
    for r in reqs:
        v = answers.get(r.get("key") or "", "")
        if v and not (r.get("a") or "").strip():
            r, changed = {**r, "a": v}, True
        out.append(r)
    return out, changed


def from_quote(db, qid: str, user: CurrentUser) -> None:
    """A quotation made straight away (not from an enquiry) gets its own enquiry in New Requirement, so every
    quotation is on one screen: at Step 3 of 3 (requirements marked gathered from the quotation), with the answers
    the quotation gives filled in and the rest left for the team to ask the customer (shown in red)."""
    from app.services.quotes import fetch_quote

    if db.table("pursuits").select("id").eq("quote_id", qid).execute().data:
        return
    q = fetch_quote(db, qid)
    answers = _quote_answers(q)
    title = (answers["dut"] or f"Quotation {q['ref_no']}")[:200]
    etype = _type_from_text(" ".join([title, *(i.get("description") or "" for i in q.get("quote_items") or [])]))
    on = date.fromisoformat(q["quote_date"])
    name = my_name(db, user)
    body = PursuitIn(title=title, customer_id=q["customer_id"], contact_name=q.get("kind_attn") or "", source="other",
                     enquiry_type=etype, received_on=on, est_value=q.get("subtotal") or None, currency=q.get("currency") or "INR",
                     owner_name=name if name in _handler_names(db) else "")
    reqs, _ = _fill(rq.seed(checklist(db)[rq.group_of(etype)]), answers)
    # The enquiry takes the quotation's number when it is in the shared series and free.
    taken = db.table("pursuits").select("id").eq("enq_no", q["ref_no"]).execute().data
    enq_no = q["ref_no"] if enq_seq(q["ref_no"], financial_year(on)) is not None and not taken else _next_no(db, on)
    db.table("pursuits").insert({
        **_sync_customer(db, _row(db, body)), "enq_no": enq_no, "created_by": user.id, "status": "open",
        "outcome_note": "", "closed_on": None, "quote_id": qid, "customer_po_id": None, "requirements": reqs,
        "steps": {"enquiry": {"status": "done", "on": on.isoformat(), "by": name},
                  "requirements": {"status": "done", "on": today_ist().isoformat(), "by": name,
                                   "note": f"Filled from quotation {q['ref_no']}"}},
    }).execute()


def refill_from_quote(db, qid: str) -> None:
    """After a quotation is edited: its enquiry's still-empty answers are filled from it."""
    from app.services.quotes import fetch_quote

    rows = db.table("pursuits").select("id, requirements").eq("quote_id", qid).execute().data
    if not rows:
        return
    answers = _quote_answers(fetch_quote(db, qid))
    for p in rows:
        reqs, changed = _fill(p.get("requirements") or [], answers)
        if changed:
            db.table("pursuits").update({"requirements": reqs, "updated_at": _now()}).eq("id", p["id"]).execute()


def generate_quote(db, pid: str, user: CurrentUser) -> dict:
    """The "Generate quotation" button: once requirements are gathered, the enquiry's draft quotation is made
    (or the linked one kept) and the quotation step is marked done."""
    p = fetch(db, pid)
    if p["status"] != "open":
        raise HTTPException(422, "This enquiry is closed. Set its status back to Quotation in progress first.")
    if next(s for s in p["steps"] if s["key"] == "requirements")["status"] != "done":
        raise HTTPException(422, "Tick Requirements gathered first.")
    if not p.get("quote_id"):
        if not p.get("customer_id"):
            raise HTTPException(422, "Add this company to the Customer list first (Edit the enquiry and pick or add the customer).")
        _ensure_quote(db, pid, user.id)
    steps = _raw_steps(db, pid)
    if not steps.get("quote"):
        q = db.table("pursuits").select("quotes(ref_no)").eq("id", pid).execute().data[0].get("quotes") or {}
        steps["quote"] = {"status": "done", "on": today_ist().isoformat(), "by": my_name(db, user),
                          "note": q.get("ref_no", "")}
        _save_steps(db, pid, steps)
    return fetch(db, pid)


def link_quote(db, pid: str, quote_id: str | None) -> dict:
    p = fetch(db, pid)
    if quote_id:
        q = db.table("quotes").select("id, customer_id").eq("id", quote_id).execute().data
        if not q:
            raise HTTPException(422, "Quotation not found")
        if p.get("customer_id") and q[0]["customer_id"] != p["customer_id"]:
            raise HTTPException(422, "That quotation is for a different customer.")
    db.table("pursuits").update({"quote_id": quote_id or None, "updated_at": _now()}).eq("id", pid).execute()
    return fetch(db, pid)


def set_outcome(db, pid: str, body: OutcomeIn, user: CurrentUser) -> dict:
    p = fetch(db, pid)
    if p["status"] != "open":
        raise HTTPException(422, "This enquiry is already closed. Reopen it first.")
    note = body.note.strip()
    if body.result == "lost" and not note:
        raise HTTPException(422, "Write why it was lost (price, delivery, went to a competitor…).")
    today = today_ist()
    extra = {"status": body.result, "closed_on": today.isoformat(), "outcome_note": note}
    po_no = body.po_no.strip()
    if body.result == "won" and po_no:
        if not p.get("customer_id"):
            raise HTTPException(422, "Add this company to the customer list and pick it on the enquiry before "
                                     "recording its PO.")
        saved = db.table("customer_pos").select("id, po_no").eq("customer_id", p["customer_id"]).execute().data
        cpo = next((r["id"] for r in saved if " ".join(r["po_no"].lower().split()) == " ".join(po_no.lower().split())), None)
        if not cpo:
            cpo = db.table("customer_pos").insert({
                "customer_id": p["customer_id"], "po_no": po_no,
                "po_date": (body.po_date or today).isoformat(), "project_name": p["title"],
                "quote_id": p.get("quote_id"), "amount": body.amount if body.amount is not None else p.get("est_value"),
                "currency": p.get("currency", "INR"), "status": "received", "notes": f"From enquiry {p['enq_no']}",
                "created_by": user.id}).execute().data[0]["id"]
        extra["customer_po_id"] = cpo
    db.table("pursuits").update({**extra, "updated_at": _now()}).eq("id", pid).execute()
    return fetch(db, pid)


def reopen(db, pid: str) -> dict:
    p = fetch(db, pid)
    if p["status"] == "open":
        return p
    db.table("pursuits").update({"status": "open", "closed_on": None, "outcome_note": "",
                                 "updated_at": _now()}).eq("id", pid).execute()
    return fetch(db, pid)


# ---- follow-ups -------------------------------------------------------------------------------

def add_note(db, pid: str, body: PursuitNoteIn, user: CurrentUser) -> dict:
    fetch(db, pid)
    if body.next_on and body.next_on < body.noted_on:
        raise HTTPException(422, "The next follow-up is before this one.")
    db.table("pursuit_notes").insert({"pursuit_id": pid, "noted_on": body.noted_on.isoformat(), "text": body.text,
                                      "next_on": body.next_on.isoformat() if body.next_on else None,
                                      "author_name": my_name(db, user), "created_by": user.id}).execute()
    db.table("pursuits").update({"updated_at": _now()}).eq("id", pid).execute()
    return fetch(db, pid)


def delete_note(db, pid: str, nid: str, user: CurrentUser) -> dict:
    note = next((n for n in fetch(db, pid)["notes"] if n["id"] == nid), None)
    if not note:
        raise HTTPException(404, "Follow-up not found")
    if user.role != "admin" and note.get("created_by") != user.id:
        raise HTTPException(403, "Only the person who wrote it or an admin can delete it.")
    db.table("pursuit_notes").delete().eq("id", nid).execute()
    return fetch(db, pid)


# ---- prices we already know ------------------------------------------------------------------

def price_check(db, q: str) -> dict:
    """Last prices paid on vendor POs and stock items matching every word of q (description or part no)."""
    words = q.lower().split()
    if not words:
        return {"po_lines": [], "stock": []}

    def hit(*texts) -> bool:
        hay = " ".join(t or "" for t in texts).lower()
        return all(w in hay for w in words)

    pos = {p["id"]: p for p in db.table("purchase_orders").select(
        "id, po_no, po_date, status, vendors(name)").neq("status", "cancelled").execute().data}
    lines = [i for i in db.table("po_items").select("po_id, description, part_no, unit, qty, unit_price").execute().data
             if i["po_id"] in pos and hit(i["description"], i["part_no"])]
    lines.sort(key=lambda i: pos[i["po_id"]].get("po_date") or "", reverse=True)
    po_lines = [{"description": i["description"], "part_no": i["part_no"], "unit": i["unit"], "qty": i["qty"],
                 "unit_price": i["unit_price"], "po_no": pos[i["po_id"]]["po_no"], "po_date": pos[i["po_id"]].get("po_date"),
                 "vendor": (pos[i["po_id"]].get("vendors") or {}).get("name", "")} for i in lines[:15]]
    from app.services.inventory import on_hand  # local import: inventory imports many services
    qty = on_hand(db)
    stock = [{"code": s["code"], "name": s["name"], "part_no": s.get("part_no", ""), "unit": s["unit"],
              "on_hand": float(qty.get(s["id"], 0))}
             for s in db.table("stock_items").select("id, code, name, part_no, unit, active").execute().data
             if s.get("active", True) and hit(s["code"], s["name"], s.get("part_no"))][:15]
    return {"po_lines": po_lines, "stock": stock}


# ---- files ------------------------------------------------------------------------------------

def _remove_stored(db, paths: list[str]) -> None:
    if paths:
        try:
            db.storage.from_(BUCKET).remove(paths)
        except Exception:  # the record is gone; a leftover file in the private bucket harms nothing
            pass


def add_file(db, pid: str, name: str, content: bytes, content_type: str | None, user_id: str,
             kind: str = "requirement", question: str = "", kinds: list[str] | None = None, note: str = "") -> None:
    fetch(db, pid)
    kinds = list(dict.fromkeys(kinds or [kind]))
    if kind not in FILE_KINDS or any(k not in FILE_KINDS for k in kinds):
        raise HTTPException(422, "Unknown file kind")
    if kind not in kinds:
        kinds.insert(0, kind)
    note = " ".join(note.split())[:80] if "other" in kinds else ""
    if not content:
        raise HTTPException(400, f"{name or 'The file'} is empty.")
    if len(content) > MAX_FILE_BYTES:
        raise HTTPException(413, f"{name} is larger than 50 MB.")
    clean = safe_name(name)
    ctype = content_type_for(clean, content_type)
    path = f"{pid}/{uuid.uuid4().hex}-{clean}"
    db.storage.from_(BUCKET).upload(path, content, {"content-type": ctype, "upsert": "false"})
    try:
        db.table("pursuit_files").insert({"pursuit_id": pid, "kind": kind, "kinds": kinds, "kind_note": note, "question": question[:40], "name": clean, "path": path,
                                          "size": len(content), "content_type": ctype,
                                          "uploaded_by": user_id}).execute()
    except Exception:
        _remove_stored(db, [path])
        raise


def _file(db, pid: str, fid: str) -> dict:
    rows = db.table("pursuit_files").select("*").eq("id", fid).eq("pursuit_id", pid).execute().data
    if not rows:
        raise HTTPException(404, "File not found")
    return rows[0]


def read_file(db, pid: str, fid: str) -> tuple[dict, bytes]:
    f = _file(db, pid, fid)
    return f, db.storage.from_(BUCKET).download(f["path"])


def delete_file(db, pid: str, fid: str, user: CurrentUser) -> None:
    f = _file(db, pid, fid)
    if user.role != "admin" and f.get("uploaded_by") != user.id:
        raise HTTPException(403, "Only the person who added the file or an admin can delete it.")
    db.table("pursuit_files").delete().eq("id", fid).execute()
    _remove_stored(db, [f["path"]])
