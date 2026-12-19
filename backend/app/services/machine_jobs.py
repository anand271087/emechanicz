"""Internal manufacturing: CNC and lathe jobs. Anyone raises a job, saying whether it comes from the design or
the assembly team. People with the "manufacturing" module (and admins) see every job, accept it, assign a
machinist, complete it and hand it to the store. Job numbers are ETS-CNC-0001-Dec 26/27 and ETS-LATHE-0001-Dec 26/27, one series
per machine restarting each financial year. Program / design files go to the private manufacturing-files bucket."""
import re
import uuid
from datetime import date, datetime, timezone

from fastapi import HTTPException

from app.deps import CurrentUser
from app.schemas.machine_job import JobIn, JobNoteIn, JobStatusIn
from app.services.customer_pos import content_type_for, safe_name
from app.services.leave import my_person
from app.services.ref_no import financial_year, today_ist
from app.services.users import creator_name, directory

T = "machine_jobs"
BUCKET = "manufacturing-files"
MAX_FILE_BYTES = 50 * 1024 * 1024
PREFIX = {"cnc": "CNC", "lathe": "LATHE"}
OLD_PREFIX = {"cnc": "CNC", "lathe": "LTH"}  # numbers before Dec 2026
MACHINE_LABELS = {"cnc": "CNC", "lathe": "Lathe"}
OPEN = ("requested", "accepted", "on_hold")
SELECT = ("*, customers(id, company_name), projects(id, title, customer_id, customers(company_name)), "
          "people(id, name), mj_notes(*), mj_files(id, name, size, content_type, created_at, uploaded_by, kind)")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def can_manage(user: CurrentUser) -> bool:
    return user.role == "admin" or "manufacturing" in user.modules


def can_count(user: CurrentUser) -> bool:
    """The inventory lead: admins and members with the inventory module update the materials' stock each week."""
    return user.role == "admin" or "inventory" in user.modules


def _guess_team(person: dict | None) -> str:
    t = ((person or {}).get("team") or "").lower()
    return "assembly" if "assembl" in t else "design" if "design" in t else "other"


def _requester(db, name: str) -> dict:
    """The department of whoever asked (their People record's team, matched by name) and the team it maps to."""
    key = " ".join(name.split()).lower()
    people = [p for p in db.table("people").select("name, team, active").execute().data if " ".join(p["name"].split()).lower() == key]
    people.sort(key=lambda p: not p.get("active", True))
    dept = " ".join(((people[0].get("team") if people else "") or "").split())
    return {"requester_team": dept, "team": _guess_team({"team": dept})}


def me(db, user: CurrentUser) -> dict:
    manage = can_manage(user)
    projects = db.table("projects").select("id, title, status, customer_id, customers(company_name)").execute().data
    people_all = db.table("people").select("id, name, team, active").execute().data
    active = sorted(({"id": p["id"], "name": p["name"]} for p in people_all if p.get("active", True)),
                    key=lambda p: p["name"].lower())
    people = active if manage else []
    mine = my_person(db, user)
    return {"can_manage": manage, "can_count": can_count(user), "today": today_ist().isoformat(),
            "team": _guess_team(mine),
            "my_name": mine["name"] if mine else creator_name(directory(db), user.id),
            "requesters": [p["name"] for p in active],
            # Department per person, shown beside "Requested by" (People → team).
            "departments": {p["name"]: " ".join((p.get("team") or "").split()) for p in people_all if p.get("active", True)},
            "materials": materials(db),
            "customers": sorted(({"id": c["id"], "name": c["company_name"]}
                                 for c in db.table("customers").select("id, company_name").execute().data),
                                key=lambda c: c["name"].lower()),
            "projects": sorted(({"id": p["id"], "title": p["title"], "customer_id": p.get("customer_id"),
                                 "customer": (p.get("customers") or {}).get("company_name", "")}
                                for p in projects if p["status"] not in ("completed", "cancelled")),
                               key=lambda p: p["title"].lower()),
            "people": people}


# ---- numbers -----------------------------------------------------------------------------------

MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")


def format_job_no(machine: str, seq: int, on: date) -> str:
    """ETS-CNC-0001-Dec 26/27: the machine's own count in the financial year, then the month raised and the FY."""
    return f"ETS-{PREFIX[machine]}-{seq:04d}-{MONTHS[on.month - 1]} {financial_year(on).replace('-', '/')}"


def _next_no(db, machine: str, on: date) -> str:
    """One more than the highest number of this machine in the financial year of `on` (new ETS-… numbers and
    the older CNC-001/26-27 / LTH-001/26-27 ones both count)."""
    fy = financial_year(on)
    rows = db.table(T).select("job_no").eq("machine", machine).execute().data
    pats = [re.compile(rf"ETS-{PREFIX[machine]}-(\d+)-[a-z]{{3}} {re.escape(fy.replace('-', '/'))}", re.I),
            re.compile(rf"{OLD_PREFIX[machine]}-(\d+)/{re.escape(fy)}", re.I)]
    seq = max((int(m.group(1)) for r in rows for p in pats if (m := p.fullmatch(r["job_no"].strip()))), default=0) + 1
    return format_job_no(machine, seq, on)


# ---- reading -----------------------------------------------------------------------------------

def _shape(r: dict, today: str | None = None) -> dict:
    today = today or today_ist().isoformat()
    cu = r.pop("customers", None) or {}
    pr = r.pop("projects", None) or {}
    pe = r.pop("people", None) or {}
    notes = sorted(r.pop("mj_notes", None) or [], key=lambda n: (n["on_date"], n.get("created_at") or ""), reverse=True)
    files = sorted(r.pop("mj_files", None) or [], key=lambda f: f.get("created_at") or "")
    for f in files:
        f["kind"] = f.get("kind") or "other"
    return {**r, "notes_log": notes, "files": files, "work_status": r.get("work_status") or "not_started",
            "requester_team": r.get("requester_team") or "",
            "customer": cu.get("company_name") or (pr.get("customers") or {}).get("company_name", ""),
            "project_title": pr.get("title") or r.get("project_name") or "",
            "assigned_name": pe.get("name", ""),
            "late": bool(r["status"] in OPEN and r.get("needed_by") and r["needed_by"] < today)}


def _fetch(db, jid: str) -> dict:
    rows = db.table(T).select(SELECT).eq("id", jid).execute().data
    if not rows:
        raise HTTPException(404, "Job not found")
    return rows[0]


def _may_see(db, r: dict, user: CurrentUser) -> None:
    """The manufacturing team, whoever raised the job, and the machinist it is assigned to."""
    if can_manage(user) or r["requested_by"] == user.id:
        return
    if r.get("assigned_person_id"):
        person = my_person(db, user)
        if person and person["id"] == r["assigned_person_id"]:
            return
    raise HTTPException(403, "This isn't your job.")


def _is_machinist(db, r: dict, user: CurrentUser) -> bool:
    if not r.get("assigned_person_id"):
        return False
    person = my_person(db, user)
    return bool(person and person["id"] == r["assigned_person_id"])


def fetch(db, jid: str, user: CurrentUser) -> dict:
    r = _fetch(db, jid)
    _may_see(db, r, user)
    return {**_shape(r), "can_set_work": can_manage(user) or _is_machinist(db, r, user)}


WORK_FOR_STATUS = {"requested": "not_started", "completed": "completed", "given_to_store": "completed"}


def set_work_status(db, jid: str, work: str, user: CurrentUser) -> dict:
    """The machinist (or the manufacturing team) says how the work stands; the job follows: in progress accepts a job
    still waiting, completed completes it (today), and going back from completed reopens it as accepted."""
    r = _fetch(db, jid)
    if not (can_manage(user) or _is_machinist(db, r, user)):
        raise HTTPException(403, "Only the machinist on this job (or the manufacturing team) can say how the work stands.")
    if r["status"] in ("cancelled", "on_hold", "given_to_store"):
        raise HTTPException(409, f"This job is {r['status'].replace('_', ' ')}; the manufacturing team has to reopen it first.")
    day = today_ist().isoformat()
    upd: dict = {"work_status": work, "updated_at": _now()}
    if work == "completed":
        upd.update(status="completed", accepted_on=r.get("accepted_on") or day, completed_on=r.get("completed_on") or day)
    elif work == "in_progress" or r["status"] == "completed":
        upd.update(status="accepted", accepted_on=r.get("accepted_on") or day, completed_on=None)
    db.table(T).update(upd).eq("id", jid).execute()
    return fetch(db, jid, user)


def list_jobs(db, user: CurrentUser, machine: str, scope: str = "mine", status: str = "", project_id: str = "") -> list[dict]:
    if machine not in PREFIX:
        raise HTTPException(404, "No such machine")
    q = db.table(T).select(SELECT).eq("machine", machine)
    if scope == "all":
        if not can_manage(user):
            raise HTTPException(403, "Only the manufacturing team sees every job.")
    else:
        q = q.eq("requested_by", user.id)
    if project_id:
        q = q.eq("project_id", project_id)
    rows = q.execute().data
    if status == "open":
        rows = [r for r in rows if r["status"] in OPEN]
    elif status:
        rows = [r for r in rows if r["status"] == status]
    today = today_ist().isoformat()
    out = [_shape(r, today) for r in rows]
    # Open jobs first: urgent, then earliest needed; the rest newest first.
    rank = {"requested": 0, "accepted": 0, "on_hold": 1, "completed": 2, "given_to_store": 3, "cancelled": 4}
    out.sort(key=lambda r: r.get("created_at") or "", reverse=True)
    out.sort(key=lambda r: (rank[r["status"]], (not r["urgent"], r.get("needed_by") or "9999") if rank[r["status"]] < 2 else (0, "")))
    return out


# ---- writing -----------------------------------------------------------------------------------

def _fields(db, body: JobIn, user: CurrentUser) -> dict:
    customer_id = body.customer_id or None
    project_id = body.project_id or None
    if project_id:
        rows = db.table("projects").select("id, customer_id").eq("id", project_id).execute().data
        if not rows:
            raise HTTPException(422, "Project not found")
        customer_id = customer_id or rows[0].get("customer_id")
    if customer_id and not db.table("customers").select("id").eq("id", customer_id).execute().data:
        raise HTTPException(422, "Customer not found")
    dims = mm_fields(body)
    out = {"customer_id": customer_id, "project_id": project_id,
           "project_name": "" if project_id else body.project_name, "part_name": body.part_name,
           "drawing_no": body.drawing_no, "material": body.material, "grade": body.grade, **dims,
           "size": size_text(dims) or body.size, "qty": body.qty,
           "unit": body.unit, "needed_by": body.needed_by.isoformat() if body.needed_by else None,
           "urgent": body.urgent, "notes": body.notes.strip()}
    if can_manage(user):
        out["assigned_person_id"] = _check_person(db, body.assigned_person_id)
    return out


def _mm(v: float | None) -> str:
    return f"{v:g}" if v is not None else ""


def mm_fields(body: JobIn) -> dict:
    """The size in mm for the shape: plate = length x width x thickness, rod = diameter x length."""
    if body.shape == "plate":
        return {"shape": "plate", "length_mm": body.length_mm, "width_mm": body.width_mm, "thickness_mm": body.thickness_mm,
                "dia_mm": None}
    if body.shape == "rod":
        return {"shape": "rod", "length_mm": body.length_mm, "width_mm": None, "thickness_mm": None, "dia_mm": body.dia_mm}
    return {"shape": "", "length_mm": None, "width_mm": None, "thickness_mm": None, "dia_mm": None}


def size_text(d: dict) -> str:
    """"300 × 200 × 12 mm" for a plate, "Ø50 × 120 mm" for a rod; blank when no mm size is given."""
    if d["shape"] == "plate":
        parts = [_mm(d[k]) for k in ("length_mm", "width_mm", "thickness_mm") if d[k] is not None]
    elif d["shape"] == "rod":
        parts = ([f"Ø{_mm(d['dia_mm'])}"] if d["dia_mm"] is not None else []) + ([_mm(d["length_mm"])] if d["length_mm"] is not None else [])
    else:
        parts = []
    return f"{' × '.join(parts)} mm" if parts else ""


def materials(db) -> list[dict]:
    rows = db.table("app_settings").select("value").eq("key", "mfg_materials").execute().data
    return rows[0]["value"] if rows else []


STOCK_KEYS = ("qty", "unit", "counted_on", "counted_by")


def find_material(listed: list[dict], name: str, grade: str = "") -> dict | None:
    """The listed material a job points to: an exact name + grade match, else the only entry with that name
    (as findMaterial in mfgLogic.ts)."""
    n, g = _mkey(name, grade)
    if not n:
        return None
    same = [m for m in listed if _mkey(m.get("name", ""))[0] == n]
    if g:
        exact = next((m for m in same if _mkey("", m.get("grade", ""))[1] == g), None)
        if exact:
            return exact
    return same[0] if len(same) == 1 else None


def _mkey(name: str, grade: str = "") -> tuple[str, str]:
    return (" ".join((name or "").split()).lower(), " ".join((grade or "").split()).lower())


def _store_materials(db, out: list[dict]) -> None:
    if db.table("app_settings").select("key").eq("key", "mfg_materials").execute().data:
        db.table("app_settings").update({"value": out}).eq("key", "mfg_materials").execute()
    else:
        db.table("app_settings").insert({"key": "mfg_materials", "value": out}).execute()


def save_materials(db, items: list, user: CurrentUser) -> list[dict]:
    """The manufacturing team edits the list; each entry keeps its last stock count (matched by name and grade)."""
    if not can_manage(user):
        raise HTTPException(403, "Only the manufacturing team can change the materials list.")
    before = {_mkey(m.get("name", ""), m.get("grade", "")): m for m in materials(db)}
    out, seen, by = [], set(), None
    for m in items:
        key = _mkey(m.name, m.grade)
        if key in seen:
            raise HTTPException(422, f"{m.name}{f' ({m.grade})' if m.grade else ''} is in the list twice.")
        seen.add(key)
        old = before.get(key, {})
        stock = {k: old[k] for k in STOCK_KEYS if k in old}
        if m.qty is not None:
            qty = round(m.qty, 3)
            qty = int(qty) if qty == int(qty) else qty
            unit = " ".join(m.unit.split()) or old.get("unit") or "Nos"
            if old.get("qty") != qty or old.get("unit") != unit:  # a new or changed quantity is a count made today
                if by is None:
                    person = my_person(db, user)
                    by = person["name"] if person else creator_name(directory(db), user.id)
                stock = {"qty": qty, "unit": unit, "counted_on": today_ist().isoformat(), "counted_by": by}
        out.append({"name": m.name, "grade": m.grade, "size": m.size, **({"shape": m.shape} if m.shape else {}),
                    **({"machine": m.machine} if m.machine else {}), **stock})
    _store_materials(db, out)
    return out


def count_materials(db, counts: list, user: CurrentUser) -> list[dict]:
    """The inventory lead's weekly count: the quantity on hand of listed materials, dated today and signed."""
    if not can_count(user):
        raise HTTPException(403, "Only the inventory lead (inventory access) updates the stock of materials.")
    listed = materials(db)
    index = {_mkey(m.get("name", ""), m.get("grade", "")): i for i, m in enumerate(listed)}
    person = my_person(db, user)
    by = person["name"] if person else creator_name(directory(db), user.id)
    today = today_ist().isoformat()
    seen = set()
    for c in counts:
        key = _mkey(c.name, c.grade)
        if key not in index:
            raise HTTPException(422, f"{c.name}{f' ({c.grade})' if c.grade else ''} isn't in the materials list.")
        if key in seen:
            raise HTTPException(422, f"{c.name} is counted twice.")
        seen.add(key)
        qty = round(c.qty, 3)
        listed[index[key]] = {**listed[index[key]], "qty": int(qty) if qty == int(qty) else qty, "unit": c.unit or "Nos",
                              "counted_on": today, "counted_by": by}
    _store_materials(db, listed)
    return listed


def _check_person(db, pid: str | None) -> str | None:
    if pid and not db.table("people").select("id").eq("id", pid).execute().data:
        raise HTTPException(422, "Person not found")
    return pid or None


def create(db, body: JobIn, user: CurrentUser) -> dict:
    fields = _fields(db, body, user)
    person = my_person(db, user)
    own = person["name"] if person else creator_name(directory(db), user.id)
    # Members raise jobs in their own name (from their sign-in); the manufacturing team may raise one for someone else.
    name = (body.requester_name or own) if can_manage(user) else own
    row = {"assigned_person_id": None, "accepted_on": None, "completed_on": None, "stored_on": None,
           "store_received_by": "", "status_note": "", **fields, "machine": body.machine, "job_no": _next_no(db, body.machine, today_ist()),
           "requested_by": user.id, "requester_name": name, **_requester(db, name), "status": "requested"}
    saved = db.table(T).insert(row).execute().data[0]
    return fetch(db, saved["id"], user)


def _may_edit(r: dict, user: CurrentUser) -> None:
    if can_manage(user):
        return
    if r["requested_by"] != user.id:
        raise HTTPException(403, "This isn't your job.")
    if r["status"] != "requested":
        raise HTTPException(409, "The job has been accepted; ask the manufacturing team to change it.")


def update(db, jid: str, body: JobIn, user: CurrentUser) -> dict:
    r = _fetch(db, jid)
    _may_edit(r, user)
    if body.machine != r["machine"]:
        raise HTTPException(422, "A job can't move to another machine; raise a new one.")
    change = _fields(db, body, user)
    if body.requester_name and can_manage(user):
        change["requester_name"] = body.requester_name
    change.update(_requester(db, change.get("requester_name") or r["requester_name"]))
    db.table(T).update({**change, "updated_at": _now()}).eq("id", jid).execute()
    return fetch(db, jid, user)


def delete(db, jid: str, user: CurrentUser) -> None:
    r = _fetch(db, jid)
    _may_edit(r, user)
    if r["status"] not in ("requested", "cancelled") and user.role != "admin":
        raise HTTPException(409, "Work has started on this job; cancel it instead.")
    paths = [f["path"] for f in db.table("mj_files").select("path").eq("job_id", jid).execute().data]
    db.table("mj_files").delete().eq("job_id", jid).execute()
    db.table("mj_notes").delete().eq("job_id", jid).execute()
    db.table(T).delete().eq("id", jid).execute()
    _remove_stored(db, paths)


def set_status(db, jid: str, body: JobStatusIn, user: CurrentUser) -> dict:
    if not can_manage(user):
        raise HTTPException(403, "Only the manufacturing team changes where a job stands.")
    r = _fetch(db, jid)
    on = body.on_date or today_ist()
    if on > today_ist():
        raise HTTPException(422, "The date can't be in the future.")
    note = body.note.strip()
    if body.status in ("cancelled", "on_hold") and not note:
        raise HTTPException(422, "Say why, so the person who asked knows.")
    upd: dict = {"status": body.status, "status_note": note, "updated_at": _now()}
    day = on.isoformat()
    if body.status == "requested":
        upd.update(accepted_on=None, completed_on=None, stored_on=None, store_received_by="")
    elif body.status == "accepted":
        upd.update(accepted_on=r.get("accepted_on") or day, completed_on=None, stored_on=None, store_received_by="")
    elif body.status == "completed":
        upd.update(accepted_on=r.get("accepted_on") or day, completed_on=day, stored_on=None, store_received_by="")
    elif body.status == "given_to_store":
        upd.update(accepted_on=r.get("accepted_on") or day, completed_on=r.get("completed_on") or day,
                   stored_on=day, store_received_by=" ".join(body.store_received_by.split()))
    if body.status in WORK_FOR_STATUS:
        upd["work_status"] = WORK_FOR_STATUS[body.status]
    elif body.status == "accepted" and r.get("work_status") == "completed":
        upd["work_status"] = "in_progress"
    if body.assigned_person_id is not None:
        upd["assigned_person_id"] = _check_person(db, body.assigned_person_id)
    db.table(T).update(upd).eq("id", jid).execute()
    return fetch(db, jid, user)


def add_note(db, jid: str, body: JobNoteIn, user: CurrentUser) -> dict:
    r = _fetch(db, jid)
    _may_see(db, r, user)
    on = body.on_date or today_ist()
    if on > today_ist():
        raise HTTPException(422, "The date can't be in the future.")
    person = my_person(db, user)
    name = person["name"] if person else creator_name(directory(db), user.id)
    db.table("mj_notes").insert({"job_id": jid, "on_date": on.isoformat(), "text": body.text,
                                 "created_by": user.id, "by_name": name}).execute()
    return fetch(db, jid, user)


def delete_note(db, jid: str, nid: str, user: CurrentUser) -> dict:
    _may_see(db, _fetch(db, jid), user)
    rows = db.table("mj_notes").select("*").eq("id", nid).eq("job_id", jid).execute().data
    if not rows:
        raise HTTPException(404, "Update not found")
    if not (user.role == "admin" or rows[0].get("created_by") == user.id):
        raise HTTPException(403, "Only whoever wrote it (or an admin) can delete it.")
    db.table("mj_notes").delete().eq("id", nid).execute()
    return fetch(db, jid, user)


# ---- program / design files --------------------------------------------------------------------

def _remove_stored(db, paths: list[str]) -> None:
    if paths:
        try:
            db.storage.from_(BUCKET).remove(paths)
        except Exception:  # the record is gone; a leftover file in the private bucket harms nothing
            pass


def add_file(db, jid: str, name: str, content: bytes, content_type: str | None, user: CurrentUser, kind: str = "other") -> None:
    r = _fetch(db, jid)
    if not can_manage(user):
        _may_see(db, r, user)  # the requester may add files at any stage (a revised program, say)
    if not content:
        raise HTTPException(400, f"{name or 'The file'} is empty.")
    if len(content) > MAX_FILE_BYTES:
        raise HTTPException(413, f"{name} is larger than 50 MB.")
    clean = safe_name(name)
    ctype = content_type_for(clean, content_type)
    path = f"{jid}/{uuid.uuid4().hex}-{clean}"
    db.storage.from_(BUCKET).upload(path, content, {"content-type": ctype, "upsert": "false"})
    try:
        db.table("mj_files").insert({"job_id": jid, "name": clean, "path": path, "size": len(content),
                                     "content_type": ctype, "uploaded_by": user.id, "kind": kind}).execute()
    except Exception:
        _remove_stored(db, [path])
        raise


def _file(db, jid: str, fid: str) -> dict:
    rows = db.table("mj_files").select("*").eq("id", fid).eq("job_id", jid).execute().data
    if not rows:
        raise HTTPException(404, "File not found")
    return rows[0]


def read_file(db, jid: str, fid: str, user: CurrentUser) -> tuple[dict, bytes]:
    _may_see(db, _fetch(db, jid), user)
    f = _file(db, jid, fid)
    return f, db.storage.from_(BUCKET).download(f["path"])


def delete_file(db, jid: str, fid: str, user: CurrentUser) -> dict:
    _may_see(db, _fetch(db, jid), user)
    f = _file(db, jid, fid)
    if not (can_manage(user) or f.get("uploaded_by") == user.id):
        raise HTTPException(403, "Only whoever uploaded it (or the manufacturing team) can delete it.")
    db.table("mj_files").delete().eq("id", fid).execute()
    _remove_stored(db, [f["path"]])
    return fetch(db, jid, user)


def summary(db, start: str, end: str, on=None) -> dict:
    """The dashboard's machine shop: open jobs per machine, what was finished between start and end, and the
    open jobs most in need of attention (late or urgent first, then the nearest needed-by date)."""
    today = (on or today_ist()).isoformat()
    rows = db.table(T).select("id, machine, job_no, part_name, material, grade, size, shape, qty, unit, status, work_status, urgent, needed_by, "
                              "project_name, assigned_person_id, completed_on, stored_on, projects(title), customers(company_name), "
                              "people(name)").execute().data
    machines = {}
    for m in PREFIX:
        mine = [r for r in rows if r["machine"] == m]
        open_ = [r for r in mine if r["status"] in OPEN]
        machines[m] = {
            "open": len(open_),
            "requested": sum(r["status"] == "requested" for r in open_),
            "accepted": sum(r["status"] == "accepted" for r in open_),
            "on_hold": sum(r["status"] == "on_hold" for r in open_),
            # The machinist's own word on the open jobs not on hold.
            "yet_to_start": sum(_work(r) == "not_started" for r in open_ if r["status"] != "on_hold"),
            "in_progress": sum(_work(r) == "in_progress" for r in open_ if r["status"] != "on_hold"),
            "late": sum(bool(r.get("needed_by") and r["needed_by"] < today) for r in open_),
            "urgent": sum(bool(r.get("urgent")) for r in open_),
            "completed": sum(bool(r.get("completed_on") and start <= r["completed_on"] <= end) for r in mine),
            "stored": sum(bool(r.get("stored_on") and start <= r["stored_on"] <= end) for r in mine),
        }
    open_rows = [r for r in rows if r["status"] in OPEN]
    for r in open_rows:
        r["late"] = bool(r.get("needed_by") and r["needed_by"] < today)
    open_rows.sort(key=lambda r: (not r["late"], not r.get("urgent"), r.get("needed_by") or "9999", r["job_no"]))
    attention = [{"id": r["id"], "machine": r["machine"], "job_no": r["job_no"], "part_name": r["part_name"],
                  "qty": float(r["qty"]), "unit": r.get("unit") or "Nos", "status": r["status"], "work_status": _work(r),
                  "urgent": bool(r.get("urgent")),
                  "late": r["late"], "needed_by": r.get("needed_by"),
                  "project": (r.get("projects") or {}).get("title") or r.get("project_name") or "",
                  "customer": (r.get("customers") or {}).get("company_name", ""),
                  "machinist": (r.get("people") or {}).get("name", "")} for r in open_rows[:6]]
    return {"machines": machines, "attention": attention, "by_machinist": _workload(rows, start, end, today),
            "unassigned": sum(1 for r in open_rows if not r.get("assigned_person_id")),
            "materials": _material_use(materials(db), rows, start, end)}


def _material_use(listed: list[dict], rows: list[dict], start: str, end: str) -> list[dict]:
    """The materials list (in its own order) with the open jobs on each machine and the jobs completed in the period.
    A job counts against the entry with its name and grade, or the only entry with its name; materials jobs use that
    aren't listed follow (listed false), most open first."""
    out = [{"name": m.get("name", ""), "grade": m.get("grade", ""), "size": m.get("size", ""), "shape": m.get("shape") or "",
            "qty": m.get("qty"), "unit": m.get("unit", ""), "counted_on": m.get("counted_on"), "listed": True, "open": 0, "cnc": 0, "lathe": 0, "completed": 0} for m in listed]
    by_name: dict[str, list[dict]] = {}
    for e in out:
        by_name.setdefault(e["name"].lower(), []).append(e)
    extra: dict[tuple, dict] = {}
    for r in rows:
        name = " ".join((r.get("material") or "").split())
        if not name:
            continue
        grade = " ".join((r.get("grade") or "").split())
        same = by_name.get(name.lower(), [])
        hit = next((e for e in same if grade and e["grade"].lower() == grade.lower()), None) or (same[0] if len(same) == 1 else None)
        if hit is None:
            hit = extra.setdefault((name.lower(), grade.lower()), {"name": name, "grade": grade, "size": "", "shape": r.get("shape") or "",
                                                                  "qty": None, "unit": "", "counted_on": None, "listed": False, "open": 0, "cnc": 0, "lathe": 0, "completed": 0})
        if r["status"] in OPEN:
            hit["open"] += 1
            hit[r["machine"]] += 1
        if r.get("completed_on") and start <= r["completed_on"] <= end:
            hit["completed"] += 1
    rest = sorted((e for e in extra.values() if e["open"] or e["completed"]), key=lambda e: (-e["open"], -e["completed"], e["name"].lower()))
    return out + rest


def _work(r: dict) -> str:
    return r.get("work_status") or "not_started"


def _workload(rows: list[dict], start: str, end: str, today: str) -> list[dict]:
    """Per machinist: open jobs (per machine, in work / on hold, late, urgent) and jobs completed in the period.
    People with nothing open and nothing finished in the period are left out."""
    out: dict[str, dict] = {}
    for r in rows:
        pid = r.get("assigned_person_id")
        if not pid:
            continue
        w = out.setdefault(pid, {"person_id": pid, "name": (r.get("people") or {}).get("name") or "Unknown", "open": 0,
                                 "cnc": 0, "lathe": 0, "accepted": 0, "on_hold": 0, "yet_to_start": 0, "in_progress": 0,
                                 "late": 0, "urgent": 0, "completed": 0})
        if r["status"] in OPEN:
            w["open"] += 1
            w[r["machine"]] += 1
            if r["status"] in ("accepted", "on_hold"):
                w[r["status"]] += 1
            if r["status"] != "on_hold":
                w["yet_to_start" if _work(r) == "not_started" else "in_progress"] += _work(r) in ("not_started", "in_progress")
            w["late"] += bool(r.get("needed_by") and r["needed_by"] < today)
            w["urgent"] += bool(r.get("urgent"))
        if r.get("completed_on") and start <= r["completed_on"] <= end:
            w["completed"] += 1
    keep = [w for w in out.values() if w["open"] or w["completed"]]
    return sorted(keep, key=lambda w: (-w["open"], -w["late"], w["name"].lower()))
