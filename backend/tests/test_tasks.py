from datetime import date

import pytest

from app.services import tasks as svc
from tests.fakes import make_client

T = "/api/v1/tasks"
TODAY = date(2026, 12, 9)  # a Wednesday


@pytest.fixture(autouse=True)
def fixed_today(monkeypatch):
    monkeypatch.setattr(svc, "today_ist", lambda: TODAY)


def seed(db):
    db.tables["people"] += [{"id": "me", "name": "Ravi", "team": "Design", "user_id": "u1", "active": True},
                            {"id": "asha", "name": "Asha", "team": "Assembly", "user_id": "u2", "active": True},
                            {"id": "kiran", "name": "Kiran", "team": "Wiring", "user_id": None, "active": True},
                            {"id": "old", "name": "Left", "team": "", "user_id": None, "active": False}]
    db.tables["projects"].append({"id": "pr1", "title": "EOL tester", "status": "in_progress", "customer_id": None})


def test_manager_assigns_member_logs_and_completes():
    boss, db = make_client(role="user", modules=["tasks"], can_assign_tasks=True, user_id="u2")
    seed(db)
    me = boss.get(f"{T}/me").json()
    assert me["is_manager"] and [p["name"] for p in me["people"]] == ["Asha", "Kiran", "Ravi"]
    assert me["projects"][0]["title"] == "EOL tester"
    r = boss.post(T, json={"person_id": "me", "title": " Draw  2D  layout ", "project_id": "pr1", "start_on": "2026-12-09",
                           "planned_hours": 6})
    assert r.status_code == 201 and r.json()["title"] == "Draw 2D layout" and r.json()["end_on"] == "2026-12-09"
    tid = r.json()["id"]
    week = boss.post(T, json={"person_id": "me", "title": "Fixture assembly", "kind": "weekly", "start_on": "2026-12-07",
                              "end_on": "2026-12-12"}).json()
    assert boss.post(T, json={"person_id": "me", "title": "x", "start_on": "2026-12-09", "end_on": "2026-12-01"}).status_code == 422

    # The member (Ravi, u1) sees only his tasks and logs hours.
    from app import deps
    from app.main import app
    app.dependency_overrides[deps.get_current_user] = lambda: deps.CurrentUser(id="u1", role="user", modules=["tasks"])
    mine = boss.get(T, params={"start": "2026-12-07", "end": "2026-12-13"}).json()
    assert {t["title"] for t in mine} == {"Draw 2D layout", "Fixture assembly"}
    assert boss.put(f"{T}/{tid}/logs", json={"on_date": "2026-12-09", "hours": 4}).json()["hours"] == 4
    assert boss.put(f"{T}/{tid}/logs", json={"on_date": "2026-12-09", "hours": 2, "note": "half day"}).json()["hours"] == 2
    assert boss.put(f"{T}/{week['id']}/logs", json={"on_date": "2026-12-09", "hours": 23}).status_code == 422  # 2 + 23 > 24
    assert boss.put(f"{T}/{week['id']}/logs", json={"on_date": "2026-12-10", "hours": 1}).status_code == 422  # tomorrow
    assert boss.put(f"{T}/{week['id']}/logs", json={"on_date": "2026-12-06", "hours": 1}).status_code == 422  # before it starts
    assert boss.put(f"{T}/{week['id']}/logs", json={"on_date": "2026-12-08", "hours": 8}).status_code == 200
    done = boss.post(f"{T}/{tid}/done", json={"done": True}).json()
    assert done["status"] == "done" and done["done_on"] == "2026-12-09"
    # A member can't change or delete a task a manager gave.
    assert boss.put(f"{T}/{tid}", json={"title": "Mine now", "start_on": "2026-12-09"}).status_code == 403
    assert boss.delete(f"{T}/{tid}").status_code == 403
    # ...but can add, change and delete their own.
    own = boss.post(T, json={"person_id": "asha", "title": "Tidy bench", "start_on": "2026-12-09"}).json()
    assert own["person_id"] == "me"  # person_id ignored for members
    assert boss.put(f"{T}/{own['id']}", json={"title": "Tidy the bench", "start_on": "2026-12-09"}).json()["title"] == "Tidy the bench"
    assert boss.delete(f"{T}/{own['id']}").status_code == 204
    assert boss.get(f"{T}/entries", params={"on": "2026-12-09"}).status_code == 403
    # Someone else's task can't be logged.
    other = {"id": "t-asha", "person_id": "asha", "title": "Hers", "start_on": "2026-12-09", "end_on": "2026-12-09",
             "status": "open", "kind": "daily", "assigned_by": "u2"}
    db.tables["tasks"].append(other)
    assert boss.put(f"{T}/t-asha/logs", json={"on_date": "2026-12-09", "hours": 1}).status_code == 403


def test_entries_show_who_filled_in_their_day():
    c, db = make_client(role="admin")
    seed(db)
    db.tables["tasks"] += [{"id": "a", "person_id": "me", "title": "A", "start_on": "2026-12-09", "end_on": "2026-12-09",
                            "status": "done", "kind": "daily"},
                           {"id": "b", "person_id": "asha", "title": "B", "start_on": "2026-12-07", "end_on": "2026-12-12",
                            "status": "open", "kind": "weekly"}]
    db.tables["task_logs"].append({"id": "l", "task_id": "a", "person_id": "me", "on_date": "2026-12-09", "hours": 7.5})
    db.tables["leave_requests"].append({"id": "lv", "person_id": "kiran", "leave_type": "sick", "from_date": "2026-12-09",
                                        "to_date": "2026-12-09", "days": 1, "status": "approved"})
    e = c.get(f"{T}/entries", params={"on": "2026-12-09"}).json()
    assert (e["entered"], e["not_entered"], e["on_leave"], e["tasks"], e["done"], e["hours"]) == (1, 1, 1, 2, 1, 7.5)
    assert [(p["name"], p["entered"], p["on_leave"]) for p in e["people"]] == \
        [("Asha", False, False), ("Kiran", False, True), ("Ravi", True, False)]
    # Managers see everyone's tasks, or one person's.
    assert len(c.get(T, params={"start": "2026-12-07", "end": "2026-12-13"}).json()) == 2
    assert [t["person_name"] for t in c.get(T, params={"start": "2026-12-07", "end": "2026-12-13", "person_id": "asha"}).json()] == ["Asha"]
    assert c.get(T, params={"start": "2026-01-01", "end": "2026-12-31"}).status_code == 422


def test_member_without_people_link_and_module():
    c, _ = make_client(role="user", modules=["tasks"])
    assert c.get(T, params={"start": "2026-12-07", "end": "2026-12-13"}).json() == []
    assert c.post(T, json={"title": "x", "start_on": "2026-12-09"}).status_code == 409
    c, _ = make_client(role="user", modules=["quotations"])
    assert c.get(f"{T}/me").status_code == 403


def test_can_assign_tasks_is_set_with_modules(monkeypatch):
    from tests.fakes import FakeUser
    c, db = make_client(role="admin")
    db.auth.users = [FakeUser("u2", "asha@x", "Asha")]
    r = c.put("/api/v1/users/u2/modules", json={"modules": ["tasks"], "can_assign_tasks": True})
    assert r.status_code == 200 and r.json()["can_assign_tasks"] is True
    r = c.put("/api/v1/users/u2/modules", json={"modules": ["tasks", "leave"]})
    assert r.json()["can_assign_tasks"] is True  # left as it was
