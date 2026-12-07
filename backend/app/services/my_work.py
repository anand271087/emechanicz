"""My work: one page for each employee: the project stages they are on, projects and stages completed per
week / month / financial year, today's tasks and this week's hours, leave balances, their open material requests
and, for machinists, the CNC / lathe jobs assigned to them.
Works from the People record linked to the login; every figure is the signed-in person's own."""
from datetime import date, timedelta

from app.deps import CurrentUser
from app.services.leave import balances, fy_bounds, my_person
from app.services.projects import span
from app.services.ref_no import financial_year, today_ist
from app.services.tasks import list_tasks

CLOSED = ("completed", "cancelled")


def _monday(d: date) -> date:
    return d - timedelta(days=d.weekday())


def _month_start(d: date, back: int = 0) -> date:
    """First day of the month `back` months before d's (negative: after)."""
    idx = d.year * 12 + d.month - 1 - back
    return date(idx // 12, idx % 12 + 1, 1)


def _series(dates: list[str], today: date) -> dict:
    """Counts of the given ISO dates per week (last 8), per month (last 6) and in this financial year."""
    weeks = []
    for k in range(7, -1, -1):
        start = _monday(today) - timedelta(weeks=k)
        end = start + timedelta(days=6)
        weeks.append({"start": start.isoformat(), "count": sum(start.isoformat() <= d <= end.isoformat() for d in dates)})
    months = []
    for k in range(5, -1, -1):
        start = _month_start(today, k)
        end = _month_start(today, k - 1) - timedelta(days=1)
        months.append({"month": start.isoformat()[:7], "count": sum(start.isoformat() <= d <= end.isoformat() for d in dates)})
    fy_start, fy_end = fy_bounds(financial_year(today))
    return {"week": weeks[-1]["count"], "month": months[-1]["count"],
            "year": sum(fy_start.isoformat() <= d <= fy_end.isoformat() for d in dates),
            "weeks": weeks, "months": months}


def build(db, user: CurrentUser) -> dict:
    today = today_ist()
    t = today.isoformat()
    mine = [r for r in db.table("material_requests").select("id, status").eq("requested_by", user.id).execute().data]
    materials = {"to_procure": sum(r["status"] == "to_procure" for r in mine),
                 "ordered": sum(r["status"] == "ordered" for r in mine)}
    person = my_person(db, user)
    out = {"today": t, "fy": financial_year(today), "person": person, "materials": materials,
           "stages": [], "completed": None, "tasks": [], "week_hours": 0, "today_hours": 0, "leave": None, "machine_jobs": None}
    if person is None:
        return out
    pid = person["id"]

    # Project stages I'm on.
    assigns = db.table("project_assignments").select("*").eq("person_id", pid).execute().data
    stage_ids = {a["stage_id"] for a in assigns}
    stages = {s["id"]: s for s in db.table("project_stages").select("*").execute().data if s["id"] in stage_ids}
    project_ids = {a["project_id"] for a in assigns}
    projects = {p["id"]: p for p in db.table("projects")
                .select("id, title, status, due_on, completed_on, customer_po_no, customers(company_name)").execute().data
                if p["id"] in project_ids}
    rows = []
    for a in assigns:
        s, p = stages.get(a["stage_id"]), projects.get(a["project_id"])
        if not s or not p:
            continue
        start, end = span(a, s)
        open_ = s["status"] in ("not_started", "in_progress") and p["status"] not in CLOSED
        rows.append({"project_id": p["id"], "project": p["title"], "customer": (p.get("customers") or {}).get("company_name", ""),
                     "customer_po_no": p.get("customer_po_no", ""), "project_status": p["status"], "project_due": p.get("due_on"),
                     "stage_id": s["id"], "stage": s["name"], "sl_no": s["sl_no"], "status": s["status"],
                     "from": start, "to": end, "done_on": s.get("done_on"), "open": open_,
                     "overdue": bool(open_ and end and end < t)})
    rows.sort(key=lambda r: (not r["open"], r["from"] or "9999", r["project"].lower(), r["sl_no"]))
    out["stages"] = rows

    done_projects = [p["completed_on"] for p in projects.values() if p["status"] == "completed" and p.get("completed_on")]
    done_stages = [r["done_on"] for r in rows if r["status"] == "done" and r["done_on"]]
    out["completed"] = {"projects": _series(done_projects, today), "stages": _series(done_stages, today),
                        "open_projects": len({r["project_id"] for r in rows if r["project_status"] not in CLOSED}),
                        "recent": sorted(({"id": p["id"], "title": p["title"], "completed_on": p["completed_on"],
                                           "customer": (p.get("customers") or {}).get("company_name", "")}
                                          for p in projects.values() if p["status"] == "completed" and p.get("completed_on")),
                                         key=lambda p: p["completed_on"], reverse=True)[:8]}

    # Today's tasks and this week's hours.
    out["tasks"] = list_tasks(db, user, today, today, pid)
    monday = _monday(today).isoformat()
    logs = db.table("task_logs").select("on_date, hours").eq("person_id", pid).gte("on_date", monday).execute().data
    out["week_hours"] = round(sum(float(l["hours"]) for l in logs if l["on_date"] <= t), 2)
    out["today_hours"] = round(sum(float(l["hours"]) for l in logs if l["on_date"] == t), 2)

    out["machine_jobs"] = _machine_jobs(db, pid, today)

    # Leave: balances this year and requests still to come.
    reqs = db.table("leave_requests").select("id, leave_type, from_date, to_date, days, status") \
        .eq("person_id", pid).execute().data
    out["leave"] = {"balances": balances(db, pid),
                    "upcoming": sorted((r for r in reqs if r["status"] in ("pending", "approved") and r["to_date"] >= t),
                                       key=lambda r: r["from_date"])[:5]}
    return out


def _machine_jobs(db, pid: str, today: date) -> dict | None:
    """CNC / lathe jobs assigned to this person: open ones (late, then urgent, then nearest needed-by), counts as on
    the dashboard, and jobs completed per week / month / year. None when they have never been given a job."""
    from app.services.machine_jobs import OPEN, find_material, materials
    t = today.isoformat()
    rows = db.table("machine_jobs").select("id, machine, job_no, part_name, material, grade, size, qty, unit, status, work_status, urgent, "
                                           "needed_by, project_name, completed_on, projects(title), customers(company_name)") \
        .eq("assigned_person_id", pid).execute().data
    if not rows:
        return None
    open_ = [r for r in rows if r["status"] in OPEN]
    for r in open_:
        r["late"] = bool(r.get("needed_by") and r["needed_by"] < t)
    open_.sort(key=lambda r: (not r["late"], not r.get("urgent"), r.get("needed_by") or "9999", r["job_no"]))
    listed = materials(db) if open_ else []

    def stock(r: dict) -> dict | None:
        """What the store has of the job's material at the last weekly count (None if it isn't listed)."""
        m = find_material(listed, r.get("material") or "", r.get("grade") or "")
        return m and {"qty": m.get("qty"), "unit": m.get("unit") or "Nos", "counted_on": m.get("counted_on"), "size": m.get("size", "")}
    return {
        "open": len(open_), "cnc": sum(r["machine"] == "cnc" for r in open_), "lathe": sum(r["machine"] == "lathe" for r in open_),
        "accepted": sum(r["status"] == "accepted" for r in open_), "on_hold": sum(r["status"] == "on_hold" for r in open_),
        "late": sum(r["late"] for r in open_), "urgent": sum(bool(r.get("urgent")) for r in open_),
        "completed": _series([r["completed_on"] for r in rows if r.get("completed_on")], today),
        "jobs": [{"id": r["id"], "machine": r["machine"], "job_no": r["job_no"], "part_name": r["part_name"],
                  "material": r.get("material") or "", "grade": r.get("grade") or "", "size": r.get("size") or "", "qty": float(r["qty"]),
                  "unit": r.get("unit") or "Nos", "status": r["status"],
                  "work_status": r.get("work_status") or "not_started", "urgent": bool(r.get("urgent")), "late": r["late"],
                  "needed_by": r.get("needed_by"), "stock": stock(r),
                  "project": (r.get("projects") or {}).get("title") or r.get("project_name") or "",
                  "customer": (r.get("customers") or {}).get("company_name", "")} for r in open_],
    }
