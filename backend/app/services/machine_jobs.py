"""Internal manufacturing: CNC and lathe jobs. Anyone raises a job, saying whether it comes from the design or
the assembly team. People with the "manufacturing" module (and admins) see every job, accept it, assign a
machinist, complete it and hand it to the store. Job numbers are CNC-001/26-27 and LTH-001/26-27, one series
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
PREFIX = {"cnc": "CNC", "lathe": "LTH"}
MACHINE_LABELS = {"cnc": "CNC", "lathe": "Lathe"}
OPEN = ("requested", "accepted", "on_hold")
SELECT = ("*, customers(id, company_name), projects(id, title, customer_id, customers(company_name)), "
          "people(id, name), mj_notes(*), mj_files(id, name, size, content_type, created_at, uploaded_by)")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def can_manage(user: CurrentUser) -> bool:
    return user.role == "admin" or "manufacturing" in user.modules


def _guess_team(person: dict | None) -> str:
    t = ((person or {}).get("team") or "").lower()
    return "assembly" if "assembl" in t else "design" if "design" in t else "design"


def me(db, user: CurrentUser) -> dict:
    manage = can_manage(user)
    projects = db.table("projects").select("id, title, status, customer_id, customers(company_name)").execute().data
    people = []
    if manage:
        people = sorted(({"id": p["id"], "name": p["name"]} for p in
                         db.table("people").select("id, name, active").execute().data if p.get("active", True)),
                        key=lambda p: p["name"].lower())
    return {"can_manage": manage, "today": today_ist().isoformat(),
            "team": _guess_team(my_person(db, user)),
            "customers": sorted(({"id": c["id"], "name": c["company_name"]}
                                 for c in db.table("customers").select("id, company_name").execute().data),
                                key=lambda c: c["name"].lower()),
            "projects": sorted(({"id": p["id"], "title": p["title"], "customer_id": p.get("customer_id"),
                                 "customer": (p.get("customers") or {}).get("company_name", "")}
                                for p in projects if p["status"] not in ("completed", "cancelled")),
                               key=lambda p: p["title"].lower()),
            "people": people}


# ---- numbers -----------------------------------------------------------------------------------

def format_job_no(machine: str, seq: int, fy: str) -> str:
    return f"{PREFIX[machine]}-{seq:03d}/{fy}"


def _next_no(db, machine: str, on: date) -> str:
    fy = financial_year(on)
    rows = db.table(T).select("job_no").eq("machine", machine).execute().data
    pat = re.compile(rf"{PREFIX[machine]}-(\d+)/{re.escape(fy)}", re.I)
    seq = max((int(m.group(1)) for r in rows if (m := pat.fullmatch(r["job_no"]))), default=0) + 1
    return format_job_no(machine, seq, fy)


# ---- reading -----------------------------------------------------------------------------------

def _shape(r: dict, today: str | None = None) -> dict:
    today = today or today_ist().isoformat()
    cu = r.pop("customers", None) or {}
    pr = r.pop("projects", None) or {}
    pe = r.pop("people", None) or {}
    notes = sorted(r.pop("mj_notes", None) or [], key=lambda n: (n["on_date"], n.get("created_at") or ""), reverse=True)
    files = sorted(r.pop("mj_files", None) or [], key=lambda f: f.get("created_at") or "")
    return {**r, "notes_log": notes, "files": files,
            "customer": cu.get("company_name") or (pr.get("customers") or {}).get("company_name", ""),
            "project_title": pr.get("title") or r.get("project_name") or "",
            "assigned_name": pe.get("name", ""),
            "late": bool(r["status"] in OPEN and r.get("needed_by") and r["needed_by"] < today)}


def _fetch(db, jid: str) -> dict:
    rows = db.table(T).select(SELECT).eq("id", jid).execute().data
    if not rows:
        raise HTTPException(404, "Job not found")
    return rows[0]


def _may_see(r: dict, user: CurrentUser) -> None:
    if not (can_manage(user) or r["requested_by"] == user.id):
        raise HTTPException(403, "This isn't your job.")


def fetch(db, jid: str, user: CurrentUser) -> dict:
    r = _fetch(db, jid)
    _may_see(r, user)
    return _shape(r)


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
    out = {"team": body.team, "customer_id": customer_id, "project_id": project_id,
           "project_name": "" if project_id else body.project_name, "part_name": body.part_name,
           "drawing_no": body.drawing_no, "material": body.material, "size": body.size, "qty": body.qty,
           "unit": body.unit, "needed_by": body.needed_by.isoformat() if body.needed_by else None,
           "urgent": body.urgent, "notes": body.notes.strip()}
    if can_manage(user):
        out["assigned_person_id"] = _check_person(db, body.assigned_person_id)
    return out


def _check_person(db, pid: str | None) -> str | None:
    if pid and not db.table("people").select("id").eq("id", pid).execute().data:
        raise HTTPException(422, "Person not found")
    return pid or None


def create(db, body: JobIn, user: CurrentUser) -> dict:
    fields = _fields(db, body, user)
    person = my_person(db, user)
    name = person["name"] if person else creator_name(directory(db), user.id)
    row = {"assigned_person_id": None, "accepted_on": None, "completed_on": None, "stored_on": None,
           "store_received_by": "", "status_note": "", **fields, "machine": body.machine, "job_no": _next_no(db, body.machine, today_ist()),
           "requested_by": user.id, "requester_name": name, "status": "requested"}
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
    db.table(T).update({**_fields(db, body, user), "updated_at": _now()}).eq("id", jid).execute()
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
    if body.assigned_person_id is not None:
        upd["assigned_person_id"] = _check_person(db, body.assigned_person_id)
    db.table(T).update(upd).eq("id", jid).execute()
    return fetch(db, jid, user)


def add_note(db, jid: str, body: JobNoteIn, user: CurrentUser) -> dict:
    r = _fetch(db, jid)
    _may_see(r, user)
    on = body.on_date or today_ist()
    if on > today_ist():
        raise HTTPException(422, "The date can't be in the future.")
    person = my_person(db, user)
    name = person["name"] if person else creator_name(directory(db), user.id)
    db.table("mj_notes").insert({"job_id": jid, "on_date": on.isoformat(), "text": body.text,
                                 "created_by": user.id, "by_name": name}).execute()
    return fetch(db, jid, user)


def delete_note(db, jid: str, nid: str, user: CurrentUser) -> dict:
    _may_see(_fetch(db, jid), user)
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


def add_file(db, jid: str, name: str, content: bytes, content_type: str | None, user: CurrentUser) -> None:
    r = _fetch(db, jid)
    if not can_manage(user):
        _may_see(r, user)  # the requester may add files at any stage (a revised program, say)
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
                                     "content_type": ctype, "uploaded_by": user.id}).execute()
    except Exception:
        _remove_stored(db, [path])
        raise


def _file(db, jid: str, fid: str) -> dict:
    rows = db.table("mj_files").select("*").eq("id", fid).eq("job_id", jid).execute().data
    if not rows:
        raise HTTPException(404, "File not found")
    return rows[0]


def read_file(db, jid: str, fid: str, user: CurrentUser) -> tuple[dict, bytes]:
    _may_see(_fetch(db, jid), user)
    f = _file(db, jid, fid)
    return f, db.storage.from_(BUCKET).download(f["path"])


def delete_file(db, jid: str, fid: str, user: CurrentUser) -> dict:
    _may_see(_fetch(db, jid), user)
    f = _file(db, jid, fid)
    if not (can_manage(user) or f.get("uploaded_by") == user.id):
        raise HTTPException(403, "Only whoever uploaded it (or the manufacturing team) can delete it.")
    db.table("mj_files").delete().eq("id", fid).execute()
    _remove_stored(db, [f["path"]])
    return fetch(db, jid, user)


def summary(db, on=None) -> dict:
    """Open jobs per machine for the dashboard."""
    today = (on or today_ist()).isoformat()
    rows = db.table(T).select("machine, status, urgent, needed_by").execute().data
    out = {}
    for m in PREFIX:
        open_ = [r for r in rows if r["machine"] == m and r["status"] in OPEN]
        out[m] = {"requested": sum(r["status"] == "requested" for r in open_),
                  "accepted": sum(r["status"] == "accepted" for r in open_),
                  "on_hold": sum(r["status"] == "on_hold" for r in open_),
                  "late": sum(bool(r.get("needed_by") and r["needed_by"] < today) for r in open_),
                  "urgent": sum(bool(r.get("urgent")) for r in open_)}
    return out
