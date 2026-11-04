"""Admin dashboard: who created how many quotations, for a period of the Indian financial year."""
from collections import defaultdict
from datetime import date, datetime, time, timedelta, timezone
from typing import Literal

from app.services.ref_no import IST, financial_year, today_ist
from app.services.users import creator_name, directory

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


def build(db, period: str) -> dict:
    start, end = period_range(period, today_ist())
    quotes = [q for q in _quotes_since(db, start) if start <= _created_ist(q).date() <= end]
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
    }
