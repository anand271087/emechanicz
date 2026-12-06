"""Dashboard: quotations, customer POs, vendor POs, vendor projects and leave, for a period of the Indian
financial year, plus a 12-month trend. Rupee and dollar amounts are never added together."""
from collections import defaultdict
from datetime import date, datetime, time, timedelta, timezone
from typing import Literal

from app.schemas.leave import LEAVE_TYPES
from app.services.holidays import list_holidays
from app.services.leave import LABELS
from app.services.inventory import summary as inventory_summary
from app.services.machine_jobs import summary as machine_summary
from app.services.material_requests import summary as material_summary
from app.services.purchase_orders import list_pos
from app.services.ref_no import IST, financial_year, today_ist
from app.services.users import creator_name, directory
from app.services.tasks import entries
from app.services.vendor_projects import list_projects

Period = Literal["today", "30d", "quarter", "year"]
PAGE = 1000
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


def _fy_start(d: date) -> date:
    return date(d.year if d.month >= 4 else d.year - 1, 4, 1)


def _quarter_start(d: date) -> date:
    return date(d.year, ((d.month - 1) // 3) * 3 + 1, 1)  # Jan/Apr/Jul/Oct = FY Q4/Q1/Q2/Q3


def period_range(period: str, today: date) -> tuple[date, date]:
    start = {"today": today, "30d": today - timedelta(days=29),
             "quarter": _quarter_start(today), "year": _fy_start(today)}[period]
    return start, today


def _fmt(d: date) -> str:
    return f"{d.day} {MONTHS[d.month - 1]} {d.year}"


def _label(period: str, start: date, end: date) -> str:
    span = f"{_fmt(start)} – {_fmt(end)}"
    if period == "today":
        return f"Today ({_fmt(end)})"
    if period == "30d":
        return f"Last 30 days ({span})"
    fy = financial_year(end)
    if period == "quarter":
        return f"Q{(start.month - 4) % 12 // 3 + 1} FY {fy} ({span})"
    return f"FY {fy} ({span})"


def _created_ist(row: dict) -> datetime:
    return datetime.fromisoformat(row["created_at"]).astimezone(IST)


def _quotes_since(db, start: date) -> list[dict]:
    since = datetime.combine(start, time.min, IST).astimezone(timezone.utc).isoformat()
    rows, offset = [], 0
    while True:
        page = (db.table("quotes")
                .select("id, ref_no, subtotal, currency, created_by, created_at, customers(company_name)")
                .gte("created_at", since).order("created_at", desc=True)
                .range(offset, offset + PAGE - 1).execute().data)
        rows += page
        if len(page) < PAGE:
            return rows
        offset += PAGE


def _money(v) -> float:
    return round(float(v or 0), 2)


def _is_usd(q: dict) -> bool:
    return (q.get("currency") or "INR") == "USD"


def _sums(qs: list[dict]) -> tuple[float, float]:
    """(INR total, USD total): currencies are never added together."""
    inr = _money(sum(_money(q["subtotal"]) for q in qs if not _is_usd(q)))
    usd = _money(sum(_money(q["subtotal"]) for q in qs if _is_usd(q)))
    return inr, usd


def _month_start(d: date, back: int) -> date:
    n = d.year * 12 + d.month - 1 - back
    return date(n // 12, n % 12 + 1, 1)


def build(db, period: str) -> dict:
    today = today_ist()
    start, end = period_range(period, today)
    trend_start = _month_start(today, 11)
    every = _quotes_since(db, min(start, trend_start))
    quotes = [q for q in every if start <= _created_ist(q).date() <= end]
    names = directory(db)

    def brief(q: dict) -> dict:
        return {"id": q["id"], "ref_no": q["ref_no"],
                "customer": (q.get("customers") or {}).get("company_name", ""),
                "created_at": q["created_at"], "value": _money(q["subtotal"]),
                "currency": "USD" if _is_usd(q) else "INR",
                "created_by_name": creator_name(names, q.get("created_by"))}

    people: dict[str, list[dict]] = defaultdict(list)
    customers: dict[str, list[dict]] = defaultdict(list)
    for q in quotes:
        people[q.get("created_by") or ""].append(q)
        customers[(q.get("customers") or {}).get("company_name") or "Unknown customer"].append(q)

    by_person = []
    for uid, qs in people.items():
        inr, usd = _sums(qs)
        by_person.append({"user_id": uid, "name": creator_name(names, uid), "quotations": len(qs),
                          "value": inr, "value_usd": usd,
                          "quotes": [brief(q) for q in sorted(qs, key=lambda q: q["created_at"], reverse=True)]})
    by_person.sort(key=lambda p: (-p["quotations"], -p["value"], -p["value_usd"], p["name"].lower()))

    top_customers = []
    for name, qs in customers.items():
        inr, usd = _sums(qs)
        top_customers.append({"name": name, "quotations": len(qs), "value": inr, "value_usd": usd})
    top_customers = sorted(top_customers, key=lambda c: (-c["value"], -c["value_usd"], c["name"].lower()))[:5]

    monthly = []
    if period == "year":
        by_month: dict[tuple[int, int], list[dict]] = defaultdict(list)
        for q in quotes:
            d = _created_ist(q)
            by_month[(d.year, d.month)].append(q)
        y, m = start.year, start.month
        while (y, m) <= (end.year, end.month):
            qs = by_month.get((y, m), [])
            inr, usd = _sums(qs)
            monthly.append({"month": f"{y}-{m:02d}", "label": MONTHS[m - 1],
                            "quotations": len(qs), "value": inr, "value_usd": usd})
            y, m = (y + 1, 1) if m == 12 else (y, m + 1)

    inr_total, usd_total = _sums(quotes)
    inr_count = sum(1 for q in quotes if not _is_usd(q))
    return {
        "period": period, "label": _label(period, start, end),
        "start": start.isoformat(), "end": end.isoformat(),
        "totals": {"quotations": len(quotes), "value": inr_total,
                   "average": _money(inr_total / inr_count) if inr_count else 0, "value_usd": usd_total},
        "by_person": by_person,
        "top_customers": top_customers,
        "recent": [brief(q) for q in sorted(quotes, key=lambda q: q["created_at"], reverse=True)[:10]],
        "monthly": monthly,
        **operations(db, start, end, today, every),
    }


# ---- the rest of the business: customer POs, vendor POs, vendor projects, leave --------------------------

CPO_OPEN = ("received", "in_progress", "on_hold")


def _day(r: dict, field: str) -> str:
    """The row's business date: `field` if set, else the India date it was created."""
    return r.get(field) or _created_ist(r).date().isoformat()


def _top(groups: dict[str, list[dict]], value, n: int) -> list[dict]:
    out = [{"name": k, "count": len(v), "value": _money(sum(value(r) for r in v))} for k, v in groups.items()]
    return sorted(out, key=lambda x: (-x["value"], -x["count"], x["name"].lower()))[:n]


def _customer_pos(rows: list[dict], start: str, end: str) -> dict:
    inr = [r for r in rows if (r.get("currency") or "INR") == "INR"]
    period = [r for r in rows if start <= _day(r, "po_date") <= end]
    live = [r for r in period if r["status"] != "cancelled"]
    by_customer: dict[str, list[dict]] = defaultdict(list)
    for r in live:
        if (r.get("currency") or "INR") == "INR":
            by_customer[(r.get("customers") or {}).get("company_name") or "Unknown customer"].append(r)
    status_order = ["received", "in_progress", "on_hold", "closed", "cancelled"]
    return {
        "count": len(live),
        "value": _money(sum(_money(r["amount"]) for r in live if (r.get("currency") or "INR") == "INR")),
        "value_usd": _money(sum(_money(r["amount"]) for r in live if r.get("currency") == "USD")),
        "open_count": sum(1 for r in rows if r["status"] in CPO_OPEN),
        "open_value": _money(sum(_money(r["amount"]) for r in inr if r["status"] in CPO_OPEN)),
        "by_status": [{"status": s, "count": sum(1 for r in period if r["status"] == s)} for s in status_order],
        "top_customers": _top(by_customer, lambda r: _money(r["amount"]), 5),
        "recent": [{"id": r["id"], "po_no": r["po_no"], "po_date": _day(r, "po_date"),
                    "customer": (r.get("customers") or {}).get("company_name", ""),
                    "project_name": r.get("project_name", ""), "value": _money(r["amount"]),
                    "currency": r.get("currency") or "INR", "status": r["status"]}
                   for r in sorted(period, key=lambda r: (_day(r, "po_date"), r["created_at"]), reverse=True)[:8]],
    }


def _vendor_pos(pos: list[dict], start: str, end: str) -> dict:
    period = [p for p in pos if start <= p["po_date"] <= end]
    live = [p for p in period if p["status"] != "cancelled"]
    open_ = [p for p in pos if p["status"] != "cancelled"]
    by_vendor: dict[str, list[dict]] = defaultdict(list)
    for p in live:
        by_vendor[(p.get("vendors") or {}).get("name") or "Unknown vendor"].append(p)
    status_order = ["draft", "approved", "sent", "partly_received", "received", "cancelled"]
    return {
        "count": len(live),
        "value": _money(sum(_money(p["grand_total"]) for p in live)),
        "paid": _money(sum(_money(p["paid_total"]) for p in live)),
        "by_status": [{"status": s, "count": sum(1 for p in period if p["display_status"] == s)} for s in status_order],
        "awaiting_approval": sum(1 for p in pos if p["status"] == "draft"),
        "to_receive": sum(1 for p in open_ if p["status"] in ("approved", "sent") and p["receipt_status"] != "full"),
        "balance_due": _money(sum(_money(p["balance"]) for p in open_ if p["status"] in ("approved", "sent"))),
        "top_vendors": _top(by_vendor, lambda p: _money(p["grand_total"]), 5),
    }


def _vendor_projects(projects: list[dict], start: str, end: str) -> dict:
    open_ = [p for p in projects if p["status"] not in ("completed", "cancelled")]

    def brief(p: dict) -> dict:
        return {"id": p["id"], "title": p["title"], "vendor": (p.get("vendors") or {}).get("name", ""),
                "due_on": p.get("due_on"), "days_left": p.get("days_left"), "progress": p["progress"],
                "status": p["status"]}

    by_vendor: dict[str, int] = defaultdict(int)
    for p in open_:
        by_vendor[(p.get("vendors") or {}).get("name") or "Unknown vendor"] += 1
    soon = [p for p in open_ if p["days_left"] is not None and 0 <= p["days_left"] <= 7]
    return {
        "open": len(open_),
        "overdue": sum(1 for p in open_ if p["overdue"]),
        "due_this_week": len(soon),
        "given": sum(1 for p in projects if p.get("given_on") and start <= p["given_on"] <= end),
        "completed": sum(1 for p in projects if p["status"] == "completed" and p.get("completed_on")
                         and start <= p["completed_on"] <= end),
        "average_progress": round(sum(p["progress"] for p in open_) / len(open_)) if open_ else 0,
        "by_status": [{"status": s, "count": sum(1 for p in projects if p["status"] == s)}
                      for s in ("not_started", "in_progress", "on_hold", "completed", "cancelled")],
        "by_vendor": sorted(({"name": k, "count": v} for k, v in by_vendor.items()),
                            key=lambda x: (-x["count"], x["name"].lower()))[:6],
        "attention": [brief(p) for p in sorted((p for p in open_ if p["overdue"] or p in soon),
                                               key=lambda p: p["days_left"])[:8]],
    }


def _leave(db, start: str, end: str, today: date) -> dict:
    ahead = (today + timedelta(days=14)).isoformat()
    now = today.isoformat()
    rows = (db.table("leave_requests").select("id, person_id, leave_type, from_date, to_date, days, status, "
                                              "people(id, name, team)")
            .lte("from_date", max(ahead, end)).gte("to_date", min(now, start)).execute().data)

    def brief(r: dict) -> dict:
        p = r.get("people") or {}
        return {"id": r["id"], "person_name": p.get("name", ""), "team": p.get("team", ""),
                "leave_type": r["leave_type"], "from_date": r["from_date"], "to_date": r["to_date"],
                "days": float(r["days"]), "status": r["status"]}

    approved = [r for r in rows if r["status"] == "approved"]
    taken = [r for r in approved if start <= r["from_date"] <= end]
    pending = db.table("leave_requests").select("id").eq("status", "pending").execute().data
    people = [p for p in db.table("people").select("id, active").execute().data if p.get("active", True)]
    return {
        "people": len(people),
        "today": [brief(r) for r in sorted(approved, key=lambda r: r["to_date"])
                  if r["from_date"] <= now <= r["to_date"]],
        "upcoming": [brief(r) for r in sorted(rows, key=lambda r: r["from_date"])
                     if r["status"] in ("approved", "pending") and now < r["from_date"] <= ahead][:10],
        "pending_approvals": len(pending),
        "holidays": list_holidays(db, now, (today + timedelta(days=45)).isoformat())[:4],
        "by_type": [{"leave_type": t, "label": LABELS[t],
                     "days": float(sum(float(r["days"]) for r in taken if r["leave_type"] == t)),
                     "requests": sum(1 for r in taken if r["leave_type"] == t)} for t in LEAVE_TYPES],
    }


def _tasks(db, start: str, end: str, today: date) -> dict:
    """Today: who has and hasn't logged their day. The period: tasks given and done, hours logged."""
    day = entries(db, today)
    tasks = [t for t in db.table("tasks").select("id, status, start_on, end_on").lte("start_on", end)
             .gte("end_on", start).execute().data if t["status"] != "cancelled"]
    logs = db.table("task_logs").select("hours, on_date").gte("on_date", start).lte("on_date", end).execute().data
    return {"today": day, "period_tasks": len(tasks), "period_done": sum(1 for t in tasks if t["status"] == "done"),
            "period_hours": round(sum(float(l["hours"]) for l in logs), 2)}


def _trend(today: date, quotes: list[dict], cpos: list[dict], vpos: list[dict]) -> list[dict]:
    """The last 12 months to date: how many quotations, customer POs and vendor POs, and their rupee value."""
    out = []
    for back in range(11, -1, -1):
        m = _month_start(today, back)
        key = f"{m.year}-{m.month:02d}"
        qs = [q for q in quotes if _created_ist(q).strftime("%Y-%m") == key]
        cs = [c for c in cpos if c["status"] != "cancelled" and _day(c, "po_date")[:7] == key]
        vs = [v for v in vpos if v["status"] != "cancelled" and v["po_date"][:7] == key]
        out.append({"month": key, "label": MONTHS[m.month - 1], "year": m.year,
                    "quotations": len(qs), "quotation_value": _sums(qs)[0],
                    "customer_pos": len(cs),
                    "customer_po_value": _money(sum(_money(c["amount"]) for c in cs
                                                    if (c.get("currency") or "INR") == "INR")),
                    "vendor_pos": len(vs), "vendor_po_value": _money(sum(_money(v["grand_total"]) for v in vs))})
    return out


def operations(db, start: date, end: date, today: date, quotes: list[dict]) -> dict:
    s, e = start.isoformat(), end.isoformat()
    cpos = (db.table("customer_pos").select("id, po_no, po_date, project_name, amount, currency, status, created_at, "
                                            "customers(company_name)").limit(5000).execute().data)
    vpos = list_pos(db)
    return {
        "customer_pos": _customer_pos(cpos, s, e),
        "vendor_pos": _vendor_pos(vpos, s, e),
        "vendor_projects": _vendor_projects(list_projects(db), s, e),
        "leave": _leave(db, s, e, today),
        "tasks": _tasks(db, s, e, today),
        "materials": material_summary(db, today),
        "inventory": inventory_summary(db, s, e),
        "manufacturing": machine_summary(db, s, e, today),
        "trend": _trend(today, quotes, cpos, vpos),
    }
