"""Daily tasks: managers (admins and members ticked "Can assign tasks") give people tasks for a day or a week;
each person marks them done and logs hours per task per day. Managers see who has filled in their day."""
from datetime import date, datetime, timedelta, timezone

from fastapi import HTTPException

from app.deps import CurrentUser
from app.schemas.task import TaskDoneIn, TaskIn, TaskLogIn
from app.services.leave import my_person
from app.services.ref_no import today_ist
from app.services.users import creator_name, directory

MAX_DAYS = 31


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _people(db) -> dict[str, dict]:
    return {p["id"]: p for p in db.table("people").select("id, name, team, active, user_id").execute().data}


def _me(db, user: CurrentUser) -> dict:
    person = my_person(db, user)
    if person is None:
        raise HTTPException(409, "Your login isn't linked to a name in the People list yet. Ask an admin to link it.")
    return person


def me(db, user: CurrentUser) -> dict:
    person = my_person(db, user)
    people = [{"id": p["id"], "name": p["name"], "team": p.get("team", "")}
              for p in sorted(_people(db).values(), key=lambda p: p["name"].lower()) if p.get("active", True)]
    projects = [{"id": p["id"], "title": p["title"], "customer": (p.get("customers") or {}).get("company_name", "")}
                for p in db.table("projects").select("id, title, status, customers(company_name)").execute().data
                if p["status"] not in ("completed", "cancelled")]
    return {"person": person, "is_manager": user.can_assign_tasks, "today": today_ist().isoformat(),
            "people": people if user.can_assign_tasks else [], "projects": sorted(projects, key=lambda p: p["title"].lower())}


def _shape(t: dict, logs: list[dict], people: dict, projects: dict, names: dict) -> dict:
    mine = [l for l in logs if l["task_id"] == t["id"]]
    p = people.get(t["person_id"], {})
    pr = projects.get(t.get("project_id") or "", {})
    return {**t, "person_name": p.get("name", ""), "team": p.get("team", ""),
            "project_title": pr.get("title", ""), "customer": (pr.get("customers") or {}).get("company_name", ""),
            "assigned_by_name": creator_name(names, t.get("assigned_by")) if t.get("assigned_by") else "",
            "self_assigned": bool(t.get("assigned_by")) and t.get("assigned_by") == p.get("user_id"),
            "logs": sorted(mine, key=lambda l: l["on_date"]),
            "hours": round(sum(float(l["hours"]) for l in mine), 2)}


def _context(db):
    projects = {p["id"]: p for p in db.table("projects").select("id, title, customers(company_name)").execute().data}
    return _people(db), projects, directory(db)


def list_tasks(db, user: CurrentUser, start: date, end: date, person_id: str = "") -> list[dict]:
    if (end - start).days > 62 or end < start:
        raise HTTPException(422, "Ask for at most two months at a time.")
    q = db.table("tasks").select("*").lte("start_on", end.isoformat()).gte("end_on", start.isoformat())
    if not user.can_assign_tasks:
        person = my_person(db, user)
        if person is None:
            return []
        q = q.eq("person_id", person["id"])
    elif person_id:
        q = q.eq("person_id", person_id)
    tasks = [t for t in q.execute().data if t["status"] != "cancelled"]
    ids = {t["id"] for t in tasks}
    logs = [l for l in db.table("task_logs").select("*").execute().data if l["task_id"] in ids]
    people, projects, names = _context(db)
    out = [_shape(t, logs, people, projects, names) for t in tasks]
    return sorted(out, key=lambda t: (t["person_name"].lower(), t["start_on"], t["status"] == "done", t["title"].lower()))


def _fetch(db, tid: str) -> dict:
    rows = db.table("tasks").select("*").eq("id", tid).execute().data
    if not rows:
        raise HTTPException(404, "Task not found")
    return rows[0]


def fetch(db, tid: str) -> dict:
    t = _fetch(db, tid)
    logs = db.table("task_logs").select("*").eq("task_id", tid).execute().data
    return _shape(t, logs, *_context(db))


def _row(db, body: TaskIn, user: CurrentUser) -> dict:
    if user.can_assign_tasks and body.person_id:
        person = _people(db).get(body.person_id)
        if not person:
            raise HTTPException(422, "Person not found")
    else:
        person = _me(db, user)
    end = body.end_on or body.start_on
    if body.kind == "daily":
        end = body.start_on if body.end_on is None else end
    if end < body.start_on:
        raise HTTPException(422, "The end date is before the start date.")
    if (end - body.start_on).days >= MAX_DAYS:
        raise HTTPException(422, f"A task can run for at most {MAX_DAYS} days.")
    if body.project_id and not db.table("projects").select("id").eq("id", body.project_id).execute().data:
        raise HTTPException(422, "Project not found")
    return {"person_id": person["id"], "title": body.title, "details": body.details.strip(),
            "project_id": body.project_id or None, "kind": body.kind, "start_on": body.start_on.isoformat(),
            "end_on": end.isoformat(), "planned_hours": body.planned_hours}


def _may_change(db, t: dict, user: CurrentUser) -> None:
    """Managers change any task; others only tasks they gave themselves."""
    if user.can_assign_tasks:
        return
    me_ = _me(db, user)
    if t["person_id"] != me_["id"] or t.get("assigned_by") != user.id:
        raise HTTPException(403, "Only a manager can change a task they gave you.")


def create(db, body: TaskIn, user: CurrentUser) -> dict:
    row = db.table("tasks").insert({**_row(db, body, user), "assigned_by": user.id, "status": "open"}).execute().data[0]
    return fetch(db, row["id"])


def update(db, tid: str, body: TaskIn, user: CurrentUser) -> dict:
    t = _fetch(db, tid)
    _may_change(db, t, user)
    row = _row(db, body, user)
    if not user.can_assign_tasks:
        row["person_id"] = t["person_id"]
    db.table("tasks").update({**row, "updated_at": _now()}).eq("id", tid).execute()
    return fetch(db, tid)


def delete(db, tid: str, user: CurrentUser) -> None:
    t = _fetch(db, tid)
    _may_change(db, t, user)
    if not user.can_assign_tasks and db.table("task_logs").select("id").eq("task_id", tid).execute().data:
        raise HTTPException(409, "Hours are logged on this task; mark it done instead.")
    db.table("tasks").delete().eq("id", tid).execute()


def _assignee_or_manager(db, t: dict, user: CurrentUser) -> None:
    if user.can_assign_tasks:
        return
    if t["person_id"] != _me(db, user)["id"]:
        raise HTTPException(403, "This isn't your task.")


def set_done(db, tid: str, body: TaskDoneIn, user: CurrentUser) -> dict:
    t = _fetch(db, tid)
    _assignee_or_manager(db, t, user)
    db.table("tasks").update({"status": "done" if body.done else "open",
                              "done_on": today_ist().isoformat() if body.done else None,
                              "updated_at": _now()}).eq("id", tid).execute()
    return fetch(db, tid)


def log_hours(db, tid: str, body: TaskLogIn, user: CurrentUser) -> dict:
    """Set the hours spent on a task on a day (0 removes the entry). A day's total can't pass 24 hours."""
    t = _fetch(db, tid)
    _assignee_or_manager(db, t, user)
    day = body.on_date.isoformat()
    if body.on_date > today_ist():
        raise HTTPException(422, "Hours can't be logged for a day that hasn't come yet.")
    if day < t["start_on"]:
        raise HTTPException(422, "That day is before the task starts.")
    others = [l for l in db.table("task_logs").select("*").eq("person_id", t["person_id"]).eq("on_date", day)
              .execute().data if l["task_id"] != tid]
    total = sum(float(l["hours"]) for l in others) + body.hours
    if total > 24:
        raise HTTPException(422, f"That makes {total:g} hours on {day[8:]}-{day[5:7]}-{day[:4]}; a day has 24.")
    db.table("task_logs").delete().eq("task_id", tid).eq("on_date", day).execute()
    if body.hours > 0:
        db.table("task_logs").insert({"task_id": tid, "person_id": t["person_id"], "on_date": day,
                                      "hours": round(body.hours, 2), "note": body.note.strip()}).execute()
    return fetch(db, tid)


def entries(db, on: date) -> dict:
    """For one day: each active person, their tasks for the day, hours logged, and whether they've filled it in."""
    day = on.isoformat()
    people = [p for p in _people(db).values() if p.get("active", True)]
    tasks = [t for t in db.table("tasks").select("*").lte("start_on", day).gte("end_on", day).execute().data
             if t["status"] != "cancelled"]
    logs = db.table("task_logs").select("*").eq("on_date", day).execute().data
    on_leave = {r["person_id"] for r in db.table("leave_requests").select("person_id, status")
                .lte("from_date", day).gte("to_date", day).execute().data if r["status"] == "approved"}
    out = []
    for p in people:
        mine = [t for t in tasks if t["person_id"] == p["id"]]
        hours = round(sum(float(l["hours"]) for l in logs if l["person_id"] == p["id"]), 2)
        out.append({"person_id": p["id"], "name": p["name"], "team": p.get("team", ""), "has_login": bool(p.get("user_id")),
                    "tasks": len(mine), "done": sum(1 for t in mine if t["status"] == "done"), "hours": hours,
                    "entered": hours > 0, "on_leave": p["id"] in on_leave})
    out.sort(key=lambda r: (r["entered"], r["on_leave"], r["name"].lower()))
    return {"date": day, "people": out,
            "entered": sum(1 for r in out if r["entered"]),
            "not_entered": sum(1 for r in out if not r["entered"] and not r["on_leave"]),
            "on_leave": sum(1 for r in out if r["on_leave"]),
            "tasks": len(tasks), "done": sum(1 for t in tasks if t["status"] == "done"),
            "hours": round(sum(float(l["hours"]) for l in logs), 2)}


def week_of(d: date) -> tuple[date, date]:
    start = d - timedelta(days=d.weekday())
    return start, start + timedelta(days=6)
