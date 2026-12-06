"""Project tracking: customer jobs, their products, stages (with sub-steps and dates) and who works on each stage."""
from datetime import date, datetime, timezone

from fastapi import HTTPException

from app.deps import CurrentUser
from app.schemas.project import AssignmentIn, ProjectIn, StageIn, StageUpdateIn, StageTemplate
from app.services.ref_no import today_ist

SELECT = "*, customers(id, company_name), customer_pos(id, po_no, project_name), project_items(*), project_stages(*)"
CLOSED = ("completed", "cancelled")
TYPE_LABELS = {"new": "New", "reusable": "Reusable", "service": "Service", "buy_and_sell": "Buy and sell",
               "other": "Other"}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _key(s: str) -> str:
    return " ".join((s or "").lower().split())


def _iso(d: date | None) -> str | None:
    return d.isoformat() if d else None


def stage_template(db) -> list[dict]:
    rows = db.table("app_settings").select("value").eq("key", "project_stages").execute().data
    return [StageTemplate(**s).model_dump() for s in (rows[0]["value"] if rows else [])]


def _people(db) -> dict[str, dict]:
    return {p["id"]: p for p in db.table("people").select("id, name, team, active, user_id").execute().data}


def _assignments(db, project_ids: list[str] | None = None, person_id: str = "") -> list[dict]:
    q = db.table("project_assignments").select("*")
    if person_id:
        q = q.eq("person_id", person_id)
    rows = q.execute().data
    if project_ids is not None:
        keep = set(project_ids)
        rows = [r for r in rows if r["project_id"] in keep]
    return rows


def span(a: dict, stage: dict) -> tuple[str | None, str | None]:
    """When someone works on a stage: their own dates, else the stage's (an unfinished stage has no end)."""
    return (a.get("start_on") or stage.get("start_on"),
            a.get("end_on") or stage.get("end_on") or stage.get("done_on"))


def _shape(row: dict, assigns: list[dict], people: dict[str, dict], today: date) -> dict:
    items = sorted(row.pop("project_items", None) or [], key=lambda i: i["sl_no"])
    stages = sorted(row.pop("project_stages", None) or [], key=lambda s: s["sl_no"])
    for s in stages:
        s["people"] = []
        for a in assigns:
            if a["stage_id"] != s["id"]:
                continue
            p = people.get(a["person_id"], {})
            start, end = span(a, s)
            s["people"].append({"id": a["id"], "person_id": a["person_id"], "name": p.get("name", "Removed person"),
                                "team": p.get("team", ""), "start_on": a.get("start_on"), "end_on": a.get("end_on"),
                                "from": start, "to": end})
        s["people"].sort(key=lambda x: x["name"].lower())
        steps = s.get("steps") or []
        s["steps_done"] = sum(1 for x in steps if x.get("done"))
    live = [s for s in stages if s["status"] != "skipped"]
    current = next((s for s in live if s["status"] == "in_progress"), None) \
        or next((s for s in live if s["status"] == "not_started"), None)
    if row["status"] in CLOSED:
        current = None
    due = date.fromisoformat(row["due_on"]) if row.get("due_on") else None
    open_ = row["status"] not in CLOSED
    names = sorted({p["name"] for s in stages for p in s["people"]}, key=str.lower)
    return {**row, "items": items, "stages": stages,
            "current_stage": {"id": current["id"], "name": current["name"], "status": current["status"],
                              "people": [p["name"] for p in current["people"]]} if current else None,
            "stages_done": sum(1 for s in live if s["status"] == "done"), "stages_total": len(live),
            "progress": round(sum(1 for s in live if s["status"] == "done") / len(live) * 100) if live else 0,
            "people": names,
            "overdue": bool(open_ and due and due < today),
            "days_left": (due - today).days if open_ and due else None}


def fetch(db, pid: str) -> dict:
    rows = db.table("projects").select(SELECT).eq("id", pid).execute().data
    if not rows:
        raise HTTPException(404, "Project not found")
    p = _shape(rows[0], _assignments(db, [pid]), _people(db), today_ist())
    p["po_files"] = _po_files(db, p.get("customer_po_id"))
    return p


# ---- the customer PO's files, reached from the project ------------------------------------------------
# They are stored on the linked customer PO (so the Customer POs page shows them too); members with only
# Project Tracking can still upload, open and download them here.

def _po_files(db, cpo_id: str | None) -> list[dict]:
    if not cpo_id:
        return []
    rows = db.table("customer_po_files").select("id, name, size, content_type, uploaded_by, created_at").eq(
        "customer_po_id", cpo_id).execute().data
    return sorted(rows, key=lambda f: f.get("created_at") or "")


def _po_for_files(db, pid: str, user_id: str) -> str:
    """The project's customer PO, saving the typed PO number as a customer PO when it isn't one yet."""
    rows = db.table("projects").select("*").eq("id", pid).execute().data
    if not rows:
        raise HTTPException(404, "Project not found")
    p = rows[0]
    if p.get("customer_po_id"):
        return p["customer_po_id"]
    po_no = (p.get("customer_po_no") or "").strip()
    if not p.get("customer_id") or not po_no:
        raise HTTPException(422, "Pick the customer and type their PO number first, then upload the PO.")
    saved = db.table("customer_pos").select("id, po_no").eq("customer_id", p["customer_id"]).execute().data
    cpo_id = next((r["id"] for r in saved if _key(r["po_no"]) == _key(po_no)), None)
    if not cpo_id:
        cpo_id = db.table("customer_pos").insert({
            "customer_id": p["customer_id"], "po_no": po_no, "po_date": p.get("po_date"), "project_name": p["title"],
            "description": "", "amount": p.get("amount"), "currency": p.get("currency") or "INR", "status": "received",
            "notes": "Added from Project Tracking", "created_by": user_id}).execute().data[0]["id"]
    db.table("projects").update({"customer_po_id": cpo_id, "updated_at": _now()}).eq("id", pid).execute()
    return cpo_id


def add_po_file(db, pid: str, name: str, content: bytes, content_type: str | None, user_id: str) -> None:
    from app.services import customer_pos
    customer_pos.add_file(db, _po_for_files(db, pid, user_id), name, content, content_type, user_id)


def _po_file(db, pid: str, fid: str) -> tuple[str, dict]:
    cpo_id = fetch_row(db, pid).get("customer_po_id")
    f = next((x for x in _po_files(db, cpo_id) if x["id"] == fid), None)
    if not f:
        raise HTTPException(404, "File not found")
    return cpo_id, f


def read_po_file(db, pid: str, fid: str) -> tuple[dict, bytes]:
    from app.services import customer_pos
    cpo_id, _ = _po_file(db, pid, fid)
    return customer_pos.read_file(db, cpo_id, fid)


def delete_po_file(db, pid: str, fid: str, user) -> None:
    from app.services import customer_pos
    cpo_id, f = _po_file(db, pid, fid)
    if user.role != "admin" and f.get("uploaded_by") != user.id:
        raise HTTPException(403, "Only the person who uploaded it or an admin can delete this file.")
    customer_pos.delete_file(db, cpo_id, fid)


def fetch_row(db, pid: str) -> dict:
    rows = db.table("projects").select("id, customer_po_id").eq("id", pid).execute().data
    if not rows:
        raise HTTPException(404, "Project not found")
    return rows[0]


def list_projects(db, search: str = "", status: str = "", customer_id: str = "", person_id: str = "",
                  stage: str = "") -> list[dict]:
    q = db.table("projects").select(SELECT).order("po_date", desc=True)
    if customer_id:
        q = q.eq("customer_id", customer_id)
    rows = q.limit(3000).execute().data
    assigns, people, today = _assignments(db, [r["id"] for r in rows]), _people(db), today_ist()
    by_project: dict[str, list[dict]] = {}
    for a in assigns:
        by_project.setdefault(a["project_id"], []).append(a)
    out = []
    for row in rows:
        p = _shape(row, by_project.get(row["id"], []), people, today)
        if status == "open" and p["status"] in CLOSED:
            continue
        if status == "overdue" and not p["overdue"]:
            continue
        if status and status not in ("open", "overdue") and p["status"] != status:
            continue
        if person_id and not any(x["person_id"] == person_id for s in p["stages"] for x in s["people"]):
            continue
        if stage and _key((p["current_stage"] or {}).get("name", "")) != _key(stage):
            continue
        if search:
            hay = " ".join([p["title"], (p.get("customers") or {}).get("company_name", ""), p.get("customer_po_no", ""),
                            p.get("remarks", ""), *p["people"], *(i["description"] for i in p["items"])]).lower()
            if not all(w in hay for w in search.lower().split()):
                continue
        out.append(p)
    return out


def options(db) -> dict:
    from app.services.customer_pos import options as cpo_options
    return {"customers": db.table("customers").select("id, company_name").order("company_name").execute().data,
            "customer_pos": cpo_options(db),
            "people": [{"id": p["id"], "name": p["name"], "team": p["team"]}
                       for p in db.table("people").select("id, name, team, active").order("name").execute().data
                       if p.get("active", True)],
            "stages": stage_template(db)}


# ---- create / edit ----------------------------------------------------------------------------

def _row(db, body: ProjectIn) -> dict:
    customer_id, cpo_id, cpo_no = body.customer_id or None, body.customer_po_id or None, body.customer_po_no.strip()
    po_date, amount, currency = body.po_date, body.amount, body.currency
    if cpo_id:
        rows = db.table("customer_pos").select("id, customer_id, po_no, po_date, amount, currency").eq(
            "id", cpo_id).execute().data
        if not rows:
            raise HTTPException(422, "Customer PO not found")
        cpo = rows[0]
        if customer_id and cpo["customer_id"] and customer_id != cpo["customer_id"]:
            raise HTTPException(422, "That customer PO belongs to a different customer")
        customer_id = customer_id or cpo["customer_id"]
        cpo_no = cpo_no or cpo["po_no"]
        po_date = po_date or (date.fromisoformat(cpo["po_date"]) if cpo.get("po_date") else None)
        if amount is None and cpo.get("amount") is not None:
            amount, currency = float(cpo["amount"]), cpo.get("currency") or "INR"
    elif cpo_no and customer_id:  # a typed number that matches a saved customer PO is linked to it
        saved = db.table("customer_pos").select("id, po_no").eq("customer_id", customer_id).execute().data
        cpo_id = next((r["id"] for r in saved if _key(r["po_no"]) == _key(cpo_no)), None)
    if customer_id and not db.table("customers").select("id").eq("id", customer_id).execute().data:
        raise HTTPException(422, "Customer not found")
    if body.start_on and body.due_on and body.due_on < body.start_on:
        raise HTTPException(422, "The due date is before the start date.")
    for n, it in enumerate(body.items, start=1):
        if it.qty is not None and it.delivered_qty > it.qty:
            raise HTTPException(422, f"Product {n}: delivered ({it.delivered_qty:g}) is more than the quantity ({it.qty:g}).")
    status, completed = body.status, body.completed_on
    if completed and status not in CLOSED:
        status = "completed"
    if status == "completed" and not completed:
        completed = today_ist()
    if status not in CLOSED:
        completed = None
    return {"title": body.title, "customer_id": customer_id, "customer_po_id": cpo_id, "customer_po_no": cpo_no,
            "po_date": _iso(po_date), "amount": amount, "currency": currency, "project_type": body.project_type,
            "status": status, "start_on": _iso(body.start_on), "due_on": _iso(body.due_on),
            "completed_on": _iso(completed), "remarks": body.remarks.strip()}


def _replace_items(db, pid: str, body: ProjectIn) -> None:
    db.table("project_items").delete().eq("project_id", pid).execute()
    rows = [{"project_id": pid, "sl_no": n, "description": " ".join(it.description.split()), "qty": it.qty,
             "unit": it.unit.strip() or "Nos", "delivered_qty": it.delivered_qty}
            for n, it in enumerate([i for i in body.items if i.description.strip()], start=1)]
    if rows:
        db.table("project_items").insert(rows).execute()


def _stage_row(s: StageIn | StageUpdateIn, base: dict) -> dict:
    """Stage fields, keeping dates and status consistent: a done date means done; done needs a date."""
    row = dict(base)
    for f in ("status", "notes"):
        v = getattr(s, f, None)
        if v is not None:
            row[f] = v
    for f in ("start_on", "end_on", "done_on"):
        if f in s.model_fields_set or isinstance(s, StageIn):
            row[f] = _iso(getattr(s, f))
    if getattr(s, "steps", None) is not None:
        row["steps"] = [{"name": " ".join(x.name.split()), "done": x.done, "note": x.note.strip()}
                        for x in s.steps if x.name.strip()]
    if row.get("start_on") and row.get("end_on") and row["end_on"] < row["start_on"]:
        raise HTTPException(422, f"{row.get('name', 'Stage')}: the end date is before the start date.")
    if isinstance(s, StageIn) or s.status is None or s.status == "done":
        dated = isinstance(s, StageIn) or "done_on" in s.model_fields_set
        if dated and row.get("done_on") and row.get("status") != "skipped":
            row["status"] = "done"  # a done date means the stage is done
    if row.get("status") == "done" and not row.get("done_on"):
        row["done_on"] = today_ist().isoformat()
    if row.get("status") != "done":
        row["done_on"] = None
    return row


def _set_people(db, pid: str, sid: str, people: list[AssignmentIn], known: dict[str, dict]) -> None:
    rows, seen = [], set()
    for a in people:  # check everything before changing anything
        if a.person_id in seen:
            continue
        if a.person_id not in known:
            raise HTTPException(422, "Someone picked isn't in the People list")
        if a.start_on and a.end_on and a.end_on < a.start_on:
            raise HTTPException(422, f"{known[a.person_id]['name']}: the end date is before the start date.")
        seen.add(a.person_id)
        rows.append({"project_id": pid, "stage_id": sid, "person_id": a.person_id,
                     "start_on": _iso(a.start_on), "end_on": _iso(a.end_on)})
    db.table("project_assignments").delete().eq("stage_id", sid).execute()
    if rows:
        db.table("project_assignments").insert(rows).execute()


def _save_stages(db, pid: str, stages: list[StageIn]) -> None:
    have = {s["id"]: s for s in db.table("project_stages").select("*").eq("project_id", pid).execute().data}
    keep, known = set(), _people(db)
    for s in stages:  # check every stage before saving any
        _stage_row(s, {"name": s.name})
        if bad := [a for a in s.people if a.person_id not in known]:
            raise HTTPException(422, f"{s.name}: someone picked isn't in the People list ({len(bad)})")
    for n, s in enumerate(stages, start=1):
        row = _stage_row(s, {"project_id": pid, "sl_no": n, "name": s.name})
        if s.id and s.id in have:
            db.table("project_stages").update(row).eq("id", s.id).execute()
            sid = s.id
        else:
            sid = db.table("project_stages").insert(row).execute().data[0]["id"]
        keep.add(sid)
        _set_people(db, pid, sid, s.people, known)
    for sid in set(have) - keep:
        db.table("project_assignments").delete().eq("stage_id", sid).execute()
        db.table("project_stages").delete().eq("id", sid).execute()


def _follow_stages(db, pid: str) -> None:
    """Project status follows its stages: work on a stage starts the project; the last stage done completes it."""
    p = db.table("projects").select("status").eq("id", pid).execute().data[0]
    stages = [s for s in db.table("project_stages").select("status, done_on").eq("project_id", pid).execute().data
              if s["status"] != "skipped"]
    if p["status"] in ("cancelled", "on_hold") or not stages:
        return
    if all(s["status"] == "done" for s in stages):
        if p["status"] != "completed":
            last = max((s["done_on"] for s in stages if s.get("done_on")), default=today_ist().isoformat())
            db.table("projects").update({"status": "completed", "completed_on": last}).eq("id", pid).execute()
    elif p["status"] == "completed":
        db.table("projects").update({"status": "in_progress", "completed_on": None}).eq("id", pid).execute()
    elif p["status"] == "not_started" and any(s["status"] in ("in_progress", "done") for s in stages):
        db.table("projects").update({"status": "in_progress"}).eq("id", pid).execute()


def create(db, body: ProjectIn, user_id: str) -> dict:
    row = db.table("projects").insert({**_row(db, body), "created_by": user_id}).execute().data[0]
    _replace_items(db, row["id"], body)
    stages = body.stages if body.stages is not None else [StageIn(name=t["name"], steps=[{"name": x} for x in t["steps"]])
                                                          for t in stage_template(db)]
    _save_stages(db, row["id"], stages)
    if body.stages is not None:
        _follow_stages(db, row["id"])
    return fetch(db, row["id"])


def update(db, pid: str, body: ProjectIn) -> dict:
    fetch(db, pid)
    db.table("projects").update({**_row(db, body), "updated_at": _now()}).eq("id", pid).execute()
    _replace_items(db, pid, body)
    if body.stages is not None:
        _save_stages(db, pid, body.stages)
        _follow_stages(db, pid)
    return fetch(db, pid)


def update_stage(db, pid: str, sid: str, body: StageUpdateIn) -> dict:
    rows = db.table("project_stages").select("*").eq("id", sid).eq("project_id", pid).execute().data
    if not rows:
        raise HTTPException(404, "Stage not found")
    row = _stage_row(body, {k: v for k, v in rows[0].items() if k != "id"})
    db.table("project_stages").update(row).eq("id", sid).execute()
    if body.people is not None:
        _set_people(db, pid, sid, body.people, _people(db))
    _follow_stages(db, pid)
    db.table("projects").update({"updated_at": _now()}).eq("id", pid).execute()
    return fetch(db, pid)


def patch(db, pid: str, body) -> dict:
    """Change the title, customer or PO date from the list. A new customer drops a customer PO link that belongs
    to the old one, re-linking the typed PO number if the new customer has a saved PO with it."""
    rows = db.table("projects").select("*").eq("id", pid).execute().data
    if not rows:
        raise HTTPException(404, "Project not found")
    p, sent = rows[0], body.model_fields_set
    change: dict = {}
    if "title" in sent and body.title:
        change["title"] = body.title
    if "po_date" in sent:
        change["po_date"] = _iso(body.po_date)
    if "customer_id" in sent and (body.customer_id or None) != p.get("customer_id"):
        cid = body.customer_id or None
        if cid and not db.table("customers").select("id").eq("id", cid).execute().data:
            raise HTTPException(422, "Customer not found")
        change["customer_id"] = cid
        cpo_id = None
        po_no = (p.get("customer_po_no") or "").strip()
        if cid and po_no:
            saved = db.table("customer_pos").select("id, po_no").eq("customer_id", cid).execute().data
            cpo_id = next((r["id"] for r in saved if _key(r["po_no"]) == _key(po_no)), None)
        change["customer_po_id"] = cpo_id
    if change:
        db.table("projects").update({**change, "updated_at": _now()}).eq("id", pid).execute()
    return fetch(db, pid)


def set_current_stage(db, pid: str, sid: str | None) -> dict:
    """Make one stage the current one: the stages before it are done, it is under way, the ones after it not started.
    Skipped stages stay skipped. sid=None marks every stage done (the project completes)."""
    stages = fetch(db, pid)["stages"]
    if sid is not None and not any(s["id"] == sid for s in stages):
        raise HTTPException(404, "Stage not found")
    today = today_ist().isoformat()
    at = next((i for i, s in enumerate(stages) if s["id"] == sid), len(stages))
    if sid is not None and stages[at]["status"] == "skipped":
        raise HTTPException(422, f"{stages[at]['name']} is marked not needed. Reopen it on the project page first.")
    for i, s in enumerate(stages):
        if s["status"] == "skipped":
            continue
        if i < at:
            change = {"status": "done", "done_on": s.get("done_on") or today}
        elif i == at:
            change = {"status": "in_progress", "done_on": None}
        else:
            change = {"status": "not_started", "done_on": None}
        if s["status"] != change["status"] or s.get("done_on") != change["done_on"]:
            db.table("project_stages").update(change).eq("id", s["id"]).execute()
    _follow_stages(db, pid)
    db.table("projects").update({"updated_at": _now()}).eq("id", pid).execute()
    return fetch(db, pid)


def delete(db, pid: str, user: CurrentUser) -> None:
    if user.role != "admin":
        raise HTTPException(403, "Only an admin can delete a project.")
    fetch(db, pid)
    db.table("projects").delete().eq("id", pid).execute()


# ---- who works on what, when ------------------------------------------------------------------

def resources(db, start: date, end: date) -> dict:
    """Every active person with the stages they're on between start and end (each with its dates)."""
    s, e = start.isoformat(), end.isoformat()
    projects = {p["id"]: p for p in db.table("projects").select("id, title, status, due_on, customers(company_name)")
                .execute().data}
    stages = {x["id"]: x for x in db.table("project_stages").select("*").execute().data}
    people = _people(db)
    work: dict[str, list[dict]] = {}
    for a in _assignments(db):
        st, pr = stages.get(a["stage_id"]), projects.get(a["project_id"])
        if not st or not pr or pr["status"] == "cancelled" or st["status"] == "skipped":
            continue
        a_from, a_to = span(a, st)
        if a_from is None and st["status"] != "in_progress":
            continue  # no dates and not under way: nothing to place on the calendar
        if (a_from and a_from > e) or (a_to and a_to < s):
            continue
        work.setdefault(a["person_id"], []).append({
            "assignment_id": a["id"], "project_id": pr["id"], "project": pr["title"],
            "customer": (pr.get("customers") or {}).get("company_name", ""), "stage_id": st["id"], "stage": st["name"],
            "stage_status": st["status"], "from": a_from, "to": a_to, "due_on": pr.get("due_on")})
    out = []
    for pid, p in people.items():
        if not p.get("active", True) and pid not in work:
            continue
        jobs = sorted(work.get(pid, []), key=lambda j: (j["from"] or "", j["project"].lower()))
        out.append({"person_id": pid, "name": p["name"], "team": p.get("team", ""), "work": jobs})
    out.sort(key=lambda r: (not r["work"], (r["team"] or "~").lower(), r["name"].lower()))
    return {"start": s, "end": e, "people": out}
