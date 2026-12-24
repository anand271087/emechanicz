"""Leave: requests from–to by type, admin approval, yearly allowances per financial year, team calendar."""
from datetime import date, datetime, timedelta, timezone

from fastapi import HTTPException

from app.deps import CurrentUser
from app.schemas.leave import LEAVE_TYPES, LeaveDecisionIn, LeaveIn, LeaveSettings
from app.services.holidays import holiday_dates, list_holidays
from app.services.ref_no import financial_year, today_ist

SELECT = "*, people(id, name, team, user_id)"
NEEDS_NOTICE = ("casual", "others")          # Family emergency and sick leave can't be planned ahead
LABELS = {"family_emergency": "Family emergency", "sick": "Sick", "casual": "Casual", "others": "Other"}
LIVE = ("pending", "approved")


def settings(db) -> LeaveSettings:
    rows = db.table("app_settings").select("value").eq("key", "leave_settings").execute().data
    return LeaveSettings(**(rows[0]["value"] if rows else {}))


def count_days(start: date, end: date, weekly_off: list[int], holidays: set[str] | frozenset[str] = frozenset()) -> int:
    """Leave days from start to end inclusive, not counting weekly offs (Sunday by default) or company holidays."""
    days = (start + timedelta(n) for n in range((end - start).days + 1))
    return sum(1 for d in days if d.weekday() not in weekly_off and d.isoformat() not in holidays)


def fy_bounds(fy: str) -> tuple[date, date]:
    start = 2000 + int(fy[:2])
    return date(start, 4, 1), date(start + 1, 3, 31)


def my_person(db, user: CurrentUser) -> dict | None:
    rows = db.table("people").select("*").eq("user_id", user.id).execute().data
    return rows[0] if rows else None


def _person(db, pid: str) -> dict:
    rows = db.table("people").select("*").eq("id", pid).execute().data
    if not rows:
        raise HTTPException(422, "Person not found")
    return rows[0]


def balances(db, person_id: str, fy: str | None = None) -> list[dict]:
    """Per type for one person and financial year: allowance, approved (taken), pending, and what's left."""
    fy = fy or financial_year(today_ist())
    start, end = fy_bounds(fy)
    allowance = settings(db).allowance
    rows = [r for r in db.table("leave_requests").select("leave_type, days, status, from_date")
            .eq("person_id", person_id).execute().data
            if r["status"] in LIVE and start.isoformat() <= r["from_date"] <= end.isoformat()]
    out = []
    for t in LEAVE_TYPES:
        taken = sum(float(r["days"]) for r in rows if r["leave_type"] == t and r["status"] == "approved")
        pending = sum(float(r["days"]) for r in rows if r["leave_type"] == t and r["status"] == "pending")
        cap = allowance.get(t)
        out.append({"leave_type": t, "label": LABELS[t], "allowance": cap, "taken": taken, "pending": pending,
                    "left": None if cap is None else cap - taken - pending})
    return out


def _shape(r: dict, user: CurrentUser) -> dict:
    p = r.get("people") or {}
    own = bool(p.get("user_id")) and p.get("user_id") == user.id
    return {**r, "person_name": p.get("name", ""), "team": p.get("team", ""),
            "mine": own or r.get("requested_by") == user.id}  # their own leave, or leave they entered for someone


def fetch(db, lid: str, user: CurrentUser) -> dict:
    rows = db.table("leave_requests").select(SELECT).eq("id", lid).execute().data
    if not rows:
        raise HTTPException(404, "Leave request not found")
    return _shape(rows[0], user)


def list_requests(db, user: CurrentUser, status: str = "", person_id: str = "") -> list[dict]:
    """Admins see everyone's requests; members those they entered and those for their own name."""
    q = db.table("leave_requests").select(SELECT).order("from_date", desc=True)
    if user.role != "admin":
        me = my_person(db, user)
        rows = {}
        for col, val in (("requested_by", user.id), ("person_id", me["id"] if me else None)):
            if val:
                qq = db.table("leave_requests").select(SELECT).eq(col, val)
                if status:
                    qq = qq.eq("status", status)
                rows.update({r["id"]: r for r in qq.limit(2000).execute().data})
        return [_shape(r, user) for r in sorted(rows.values(), key=lambda r: r["from_date"], reverse=True)]
    if person_id:
        q = q.eq("person_id", person_id)
    if status:
        q = q.eq("status", status)
    out = [_shape(r, user) for r in q.limit(2000).execute().data]
    if user.role == "admin":  # the approver sees whether a request goes over the allowance
        cache: dict[tuple, list] = {}
        for r in out:
            if r["status"] != "pending":
                continue
            fy = financial_year(date.fromisoformat(r["from_date"]))
            bal = cache.setdefault((r["person_id"], fy), balances(db, r["person_id"], fy))
            b = next(x for x in bal if x["leave_type"] == r["leave_type"])
            r["over_allowance"] = b["left"] is not None and b["left"] < 0
    return out


def calendar(db, user: CurrentUser, start: date, end: date) -> list[dict]:
    """Approved and pending leave overlapping start..end, for the team calendar (no reasons for members)."""
    rows = db.table("leave_requests").select(SELECT).lte("from_date", end.isoformat()) \
        .gte("to_date", start.isoformat()).execute().data
    out = []
    for r in rows:
        if r["status"] not in LIVE:
            continue
        s = _shape(r, user)
        if user.role != "admin" and not s["mine"]:
            s = {k: s[k] for k in ("id", "person_id", "person_name", "team", "leave_type", "from_date", "to_date",
                                   "days", "status", "mine")}
        out.append(s)
    return sorted(out, key=lambda r: (r["from_date"], r["person_name"]))


def apply(db, body: LeaveIn, user: CurrentUser) -> dict:
    admin = user.role == "admin"
    if body.person_id:  # anyone may pick the name; a member's request still waits for an admin
        person = _person(db, body.person_id)
    else:
        person = my_person(db, user)
        if person is None:
            raise HTTPException(422, "Pick the employee the leave is for.")
    if not person.get("active", True):
        raise HTTPException(422, f"{person['name']} is marked as no longer working here.")
    if body.to_date < body.from_date:
        raise HTTPException(422, "The 'to' date is before the 'from' date.")
    cfg = settings(db)
    today = today_ist()
    if body.leave_type in NEEDS_NOTICE and not admin and (body.from_date - today).days < cfg.notice_days:
        first = today + timedelta(cfg.notice_days)
        raise HTTPException(422, f"{LABELS[body.leave_type]} leave must be requested at least {cfg.notice_days} days "
                                 f"before it starts: the earliest start is {first.strftime('%d-%m-%Y')}. "
                                 "Family emergency and sick leave don't need notice.")
    days = count_days(body.from_date, body.to_date, cfg.weekly_off, holiday_dates(db, body.from_date, body.to_date))
    if days == 0:
        raise HTTPException(422, "Those dates are all weekly off days or company holidays.")
    clash = db.table("leave_requests").select("from_date, to_date, status").eq("person_id", person["id"]) \
        .lte("from_date", body.to_date.isoformat()).gte("to_date", body.from_date.isoformat()).execute().data
    clash = [c for c in clash if c["status"] in LIVE]
    if clash:
        c = clash[0]
        raise HTTPException(409, f"{person['name']} already has leave from {_dmy(c['from_date'])} to "
                                 f"{_dmy(c['to_date'])} ({c['status']}).")
    row = {"person_id": person["id"], "leave_type": body.leave_type, "from_date": body.from_date.isoformat(),
           "to_date": body.to_date.isoformat(), "days": days, "reason": body.reason.strip(), "requested_by": user.id,
           "status": "pending"}
    if admin and person.get("user_id") != user.id:  # entered by an admin for someone: approved straight away
        row.update(status="approved", decided_by=user.id, decided_at=_now(), decision_note="Entered by admin")
    saved = db.table("leave_requests").insert(row).execute().data[0]
    return fetch(db, saved["id"], user)


def decide(db, lid: str, body: LeaveDecisionIn, admin: CurrentUser) -> dict:
    r = fetch(db, lid, admin)
    if r["status"] != "pending":
        raise HTTPException(409, f"This request is already {r['status']}.")
    if not body.approve and not body.note.strip():
        raise HTTPException(422, "Say why the leave is rejected.")
    db.table("leave_requests").update({"status": "approved" if body.approve else "rejected", "decided_by": admin.id,
                                       "decided_at": _now(), "decision_note": body.note.strip()}).eq("id", lid).execute()
    return fetch(db, lid, admin)


def cancel(db, lid: str, user: CurrentUser) -> dict:
    """A person withdraws their own pending leave, or approved leave that hasn't started; admins any live leave."""
    r = fetch(db, lid, user)
    admin = user.role == "admin"
    if not (admin or r["mine"]):
        raise HTTPException(403, "You can cancel only your own leave.")
    if r["status"] not in LIVE:
        raise HTTPException(409, f"This request is already {r['status']}.")
    if not admin and r["status"] == "approved" and r["from_date"] <= today_ist().isoformat():
        raise HTTPException(409, "This leave has started. Ask an admin to change it.")
    db.table("leave_requests").update({"status": "cancelled"}).eq("id", lid).execute()
    return fetch(db, lid, user)


def me(db, user: CurrentUser) -> dict:
    """Who I am in the People list, my balances this year, and the leave rules for the form."""
    person = my_person(db, user)
    cfg = settings(db)
    fy_start, _ = fy_bounds(financial_year(today_ist()))
    _, next_end = fy_bounds(financial_year(date(fy_start.year + 1, 4, 1)))
    return {"person": person, "holidays": list_holidays(db, fy_start.isoformat(), next_end.isoformat()), "balances": balances(db, person["id"]) if person else [],
            "settings": cfg.model_dump(), "today": today_ist().isoformat(),
            "fy": financial_year(today_ist()), "needs_notice": list(NEEDS_NOTICE)}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _dmy(iso: str) -> str:
    return "-".join(reversed(iso.split("-")))
