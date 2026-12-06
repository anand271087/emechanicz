from datetime import date, datetime, timedelta, timezone

import pytest

from app.services.dashboard import period_range
from tests.fakes import FakeUser, make_client

IST = timezone(timedelta(hours=5, minutes=30))
TODAY = date(2026, 9, 27)


@pytest.mark.parametrize("period,today,expected", [
    ("today", TODAY, (TODAY, TODAY)),
    ("30d", TODAY, (date(2026, 8, 29), TODAY)),
    ("quarter", date(2026, 9, 27), (date(2026, 7, 1), date(2026, 9, 27))),   # Q2: Jul–Sep
    ("quarter", date(2026, 5, 3), (date(2026, 4, 1), date(2026, 5, 3))),     # Q1: Apr–Jun
    ("quarter", date(2027, 1, 15), (date(2027, 1, 1), date(2027, 1, 15))),   # Q4: Jan–Mar
    ("year", date(2027, 2, 10), (date(2026, 4, 1), date(2027, 2, 10))),      # FY starts 1 April
    ("year", date(2026, 4, 1), (date(2026, 4, 1), date(2026, 4, 1))),
])
def test_period_range_uses_financial_year(period, today, expected):
    assert period_range(period, today) == expected


def ist(y, m, d, h=10):
    """An IST wall-clock time, stored as UTC like Postgres timestamptz."""
    return datetime(y, m, d, h, tzinfo=IST).astimezone(timezone.utc).isoformat()


def setup(monkeypatch, quotes):
    monkeypatch.setattr("app.services.dashboard.today_ist", lambda: TODAY)
    c, db = make_client(role="admin")
    db.auth.users = [FakeUser("u-admin", "admin@emechanicz.com", "Admin", "admin"),
                     FakeUser("u-ravi", "ravi@emechanicz.com", "Ravi Kumar"),
                     FakeUser("u-noname", "priya@emechanicz.com", "")]
    db.tables["customers"] = [{"id": "c1", "company_name": "Yale Electronics"},
                              {"id": "c2", "company_name": "MaxEye Technologies"}]
    for n, (who, cust, value, created) in enumerate(quotes, start=1):
        db.tables["quotes"].append({"id": f"q{n}", "ref_no": f"ETS/P{n}/26-27", "customer_id": cust,
                                    "subtotal": value, "created_by": who, "created_at": created,
                                    "quote_date": created[:10], "status": "draft"})
    return c, db


def dash(c, period):
    r = c.get(f"/api/v1/dashboard?period={period}")
    assert r.status_code == 200, r.text
    return r.json()


QUOTES = [
    ("u-ravi", "c1", 100000, ist(2026, 9, 27)),          # today
    ("u-ravi", "c2", 50000, ist(2026, 9, 20)),           # this month
    ("u-admin", "c1", 200000, ist(2026, 9, 27, 0)),      # today 00:xx IST = yesterday in UTC
    ("u-noname", "c2", 10000, ist(2026, 7, 2)),          # this quarter, not last 30 days
    ("u-ravi", "c1", 30000, ist(2026, 4, 5)),            # this FY, not this quarter
    ("u-admin", "c1", 999999, ist(2026, 3, 31, 23)),     # previous FY
]


def test_today_counts_by_india_date(monkeypatch):
    c, _ = setup(monkeypatch, QUOTES)
    d = dash(c, "today")
    assert d["totals"] == {"quotations": 2, "value": 300000, "average": 150000, "value_usd": 0}
    assert {p["name"]: p["quotations"] for p in d["by_person"]} == {"Admin": 1, "Ravi Kumar": 1}


def test_periods_include_the_right_quotes(monkeypatch):
    c, _ = setup(monkeypatch, QUOTES)
    assert dash(c, "30d")["totals"]["quotations"] == 3
    assert dash(c, "quarter")["totals"]["quotations"] == 4
    assert dash(c, "year")["totals"]["quotations"] == 5


def test_by_person_sorted_with_their_quotes(monkeypatch):
    c, _ = setup(monkeypatch, QUOTES)
    people = dash(c, "year")["by_person"]
    assert [(p["name"], p["quotations"], p["value"]) for p in people] == [
        ("Ravi Kumar", 3, 180000), ("Admin", 1, 200000), ("priya@emechanicz.com", 1, 10000)]
    assert [q["ref_no"] for q in people[0]["quotes"]] == ["ETS/P1/26-27", "ETS/P2/26-27", "ETS/P5/26-27"]
    assert people[0]["quotes"][0]["customer"] == "Yale Electronics"


def test_deleted_member_still_counted(monkeypatch):
    c, _ = setup(monkeypatch, [("u-gone", "c1", 5000, ist(2026, 9, 27))])
    assert dash(c, "today")["by_person"][0]["name"] == "Former team member"


def test_top_customers_by_value(monkeypatch):
    c, _ = setup(monkeypatch, QUOTES)
    top = dash(c, "year")["top_customers"]
    assert top == [{"name": "Yale Electronics", "quotations": 3, "value": 330000, "value_usd": 0},
                   {"name": "MaxEye Technologies", "quotations": 2, "value": 60000, "value_usd": 0}]


def test_recent_lists_latest_ten_with_creator(monkeypatch):
    many = [("u-ravi", "c1", 1000, ist(2026, 9, 27, 9) if n == 0 else ist(2026, 9, 1 + n)) for n in range(14)]
    c, _ = setup(monkeypatch, many)
    recent = dash(c, "year")["recent"]
    assert len(recent) == 10
    assert recent[0]["created_by_name"] == "Ravi Kumar"
    assert recent[0]["created_at"] > recent[-1]["created_at"]


def test_monthly_buckets_cover_fy_months_to_date(monkeypatch):
    c, _ = setup(monkeypatch, QUOTES)
    months = dash(c, "year")["monthly"]
    assert [m["label"] for m in months] == ["Apr", "May", "Jun", "Jul", "Aug", "Sep"]
    assert [m["quotations"] for m in months] == [1, 0, 0, 1, 0, 3]
    assert dash(c, "30d")["monthly"] == []


def test_empty_period(monkeypatch):
    c, _ = setup(monkeypatch, [])
    d = dash(c, "today")
    assert d["totals"] == {"quotations": 0, "value": 0, "average": 0, "value_usd": 0}
    assert d["by_person"] == [] and d["recent"] == [] and d["top_customers"] == []


def test_labels_name_the_financial_year(monkeypatch):
    c, _ = setup(monkeypatch, [])
    assert dash(c, "year")["label"] == "FY 26-27 (1 Apr 2026 – 27 Sep 2026)"
    assert dash(c, "quarter")["label"] == "Q2 FY 26-27 (1 Jul 2026 – 27 Sep 2026)"


def test_dashboard_for_admins_and_members_granted_it():
    c, _ = make_client(role="user")
    assert c.get("/api/v1/dashboard?period=today").status_code == 403
    c, _ = make_client(role="user", modules=["dashboard"])
    assert c.get("/api/v1/dashboard?period=today").status_code == 200


def test_operations_sections(monkeypatch):
    monkeypatch.setattr("app.services.vendor_projects.today_ist", lambda: TODAY)
    c, db = setup(monkeypatch, QUOTES)
    db.tables["customer_pos"] += [
        {"id": "cp1", "customer_id": "c1", "po_no": "Y-1", "po_date": "2026-09-10", "project_name": "Rig", "amount": 500000,
         "currency": "INR", "status": "in_progress", "created_at": ist(2026, 9, 10)},
        {"id": "cp2", "customer_id": "c2", "po_no": "M-1", "po_date": "2026-09-25", "project_name": "", "amount": 2000,
         "currency": "USD", "status": "received", "created_at": ist(2026, 9, 25)},
        {"id": "cp3", "customer_id": "c2", "po_no": "M-0", "po_date": "2026-05-01", "project_name": "", "amount": 70000,
         "currency": "INR", "status": "closed", "created_at": ist(2026, 5, 1)},
        {"id": "cp4", "customer_id": "c1", "po_no": "Y-0", "po_date": "2026-09-12", "project_name": "", "amount": 9,
         "currency": "INR", "status": "cancelled", "created_at": ist(2026, 9, 12)}]
    db.tables["vendors"] += [{"id": "v1", "name": "Precision Tools"}, {"id": "v2", "name": "Sri Fab"}]
    po = {"gst_percent": 18, "subtotal": 0, "gst_amount": 0, "tax_split": "cgst_sgst", "created_at": ist(2026, 9, 1)}
    db.tables["purchase_orders"] += [
        {**po, "id": "p1", "po_no": "PO1", "po_date": "2026-09-05", "vendor_id": "v1", "grand_total": 118000, "status": "sent"},
        {**po, "id": "p2", "po_no": "PO2", "po_date": "2026-09-20", "vendor_id": "v2", "grand_total": 5900, "status": "draft"},
        {**po, "id": "p3", "po_no": "PO3", "po_date": "2026-09-21", "vendor_id": "v2", "grand_total": 100, "status": "cancelled"}]
    db.tables["po_payments"].append({"id": "pay", "po_id": "p1", "amount": 18000, "paid_on": "2026-09-10"})
    vp = {"description": "", "customer_id": None, "customer_po_id": None, "customer_po_no": "", "project_name": "",
          "completed_on": None}
    db.tables["vendor_projects"] += [
        {**vp, "id": "vp1", "title": "Fixture plates", "vendor_id": "v1", "given_on": "2026-09-01", "due_on": "2026-09-20",
         "status": "in_progress"},
        {**vp, "id": "vp2", "title": "Brackets", "vendor_id": "v2", "given_on": "2026-09-15", "due_on": "2026-10-01",
         "status": "not_started"},
        {**vp, "id": "vp3", "title": "Covers", "vendor_id": "v2", "given_on": "2026-08-01", "due_on": "2026-08-30",
         "status": "completed", "completed_on": "2026-09-02"}]
    db.tables["vp_parts"].append({"id": "pt", "project_id": "vp1", "sl_no": 1, "description": "Plate", "part_no": "",
                                  "qty": 10, "unit": "Nos", "delivered_qty": 4})
    db.tables["people"] += [{"id": "a", "name": "Ravi", "team": "Design", "active": True},
                            {"id": "b", "name": "Asha", "team": "Testing", "active": True},
                            {"id": "x", "name": "Left", "team": "", "active": False}]
    db.tables["leave_requests"] += [
        {"id": "l1", "person_id": "a", "leave_type": "sick", "from_date": "2026-09-26", "to_date": "2026-09-28", "days": 2,
         "status": "approved"},
        {"id": "l2", "person_id": "b", "leave_type": "casual", "from_date": "2026-10-05", "to_date": "2026-10-06", "days": 2,
         "status": "pending"},
        {"id": "l3", "person_id": "b", "leave_type": "casual", "from_date": "2026-09-02", "to_date": "2026-09-02", "days": 1,
         "status": "approved"},
        {"id": "l4", "person_id": "b", "leave_type": "sick", "from_date": "2026-09-27", "to_date": "2026-09-27", "days": 1,
         "status": "rejected"}]

    d = dash(c, "30d")
    cp = d["customer_pos"]
    assert (cp["count"], cp["value"], cp["value_usd"], cp["open_count"], cp["open_value"]) == (2, 500000, 2000, 2, 500000)
    assert {s["status"]: s["count"] for s in cp["by_status"]}["cancelled"] == 1
    assert cp["top_customers"] == [{"name": "Yale Electronics", "count": 1, "value": 500000}]
    assert [r["po_no"] for r in cp["recent"]] == ["M-1", "Y-0", "Y-1"]

    vp_ = d["vendor_pos"]
    assert (vp_["count"], vp_["value"], vp_["paid"], vp_["awaiting_approval"], vp_["to_receive"], vp_["balance_due"]) == \
        (2, 123900, 18000, 1, 1, 100000)
    assert vp_["top_vendors"][0] == {"name": "Precision Tools", "count": 1, "value": 118000}

    pr = d["vendor_projects"]
    assert (pr["open"], pr["overdue"], pr["due_this_week"], pr["given"], pr["completed"], pr["average_progress"]) == \
        (2, 1, 1, 2, 1, 20)
    assert [a["title"] for a in pr["attention"]] == ["Fixture plates", "Brackets"]
    assert pr["by_vendor"] == [{"name": "Precision Tools", "count": 1}, {"name": "Sri Fab", "count": 1}]

    db.tables["holidays"] += [{"id": "h1", "on_date": "2026-10-02", "name": "Gandhi Jayanti"},
                              {"id": "h0", "on_date": "2026-08-15", "name": "Independence Day"}]
    lv = dash(c, "30d")["leave"]
    assert [h["name"] for h in lv["holidays"]] == ["Gandhi Jayanti"]
    assert lv["people"] == 2 and lv["pending_approvals"] == 1
    assert [r["person_name"] for r in lv["today"]] == ["Ravi"]
    assert [(r["person_name"], r["status"]) for r in lv["upcoming"]] == [("Asha", "pending")]
    assert {t["leave_type"]: t["days"] for t in lv["by_type"]} == {"family_emergency": 0, "sick": 2, "casual": 1, "others": 0}

    db.tables["tasks"].append({"id": "t1", "person_id": "a", "title": "x", "start_on": "2026-09-27", "end_on": "2026-09-27",
                               "status": "done", "kind": "daily"})
    db.tables["task_logs"].append({"id": "tl", "task_id": "t1", "person_id": "a", "on_date": "2026-09-27", "hours": 6})
    tk = dash(c, "30d")["tasks"]
    assert (tk["period_tasks"], tk["period_done"], tk["period_hours"]) == (1, 1, 6)
    assert (tk["today"]["entered"], tk["today"]["not_entered"]) == (1, 1)  # Ravi logged 6 h; Asha has not

    tr = d["trend"]
    assert len(tr) == 12 and tr[0]["month"] == "2025-10" and tr[-1]["month"] == "2026-09"
    sep = tr[-1]
    assert (sep["quotations"], sep["customer_pos"], sep["customer_po_value"], sep["vendor_pos"], sep["vendor_po_value"]) == \
        (3, 2, 500000, 2, 123900)
    assert next(m for m in tr if m["month"] == "2026-03")["quotations"] == 1  # previous FY still in the 12 months


def test_unknown_period_rejected():
    c, _ = make_client(role="admin")
    assert c.get("/api/v1/dashboard?period=decade").status_code == 422


def test_quote_list_shows_creator_name(monkeypatch):
    c, db = setup(monkeypatch, QUOTES[:1])
    assert c.get("/api/v1/quotes").json()[0]["created_by_name"] == "Ravi Kumar"


def test_usd_quotes_are_totalled_separately(monkeypatch):
    c, db = setup(monkeypatch, [("u-ravi", "c1", 100000, ist(2026, 9, 27)), ("u-ravi", "c2", 18090, ist(2026, 9, 27))])
    db.tables["quotes"][1]["currency"] = "USD"
    d = dash(c, "today")
    assert d["totals"] == {"quotations": 2, "value": 100000, "average": 100000, "value_usd": 18090}
    ravi = d["by_person"][0]
    assert (ravi["quotations"], ravi["value"], ravi["value_usd"]) == (2, 100000, 18090)
    assert {t["name"]: (t["value"], t["value_usd"]) for t in d["top_customers"]} == {
        "Yale Electronics": (100000, 0), "MaxEye Technologies": (0, 18090)}
    assert [r["currency"] for r in d["recent"]] == ["INR", "USD"] or [r["currency"] for r in d["recent"]] == ["USD", "INR"]
