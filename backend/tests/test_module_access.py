import time

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec

from app import deps
from tests.fakes import FakeUser, make_client

KEY = ec.generate_private_key(ec.SECP256R1())


@pytest.fixture
def signed(monkeypatch):
    monkeypatch.setattr(deps, "_signing_key", lambda token: KEY.public_key())

    def token(app_metadata):
        return jwt.encode({"sub": "u1", "email": "a@b.c", "exp": time.time() + 600,
                           "aud": "authenticated", "app_metadata": app_metadata}, KEY, algorithm="ES256")
    return token


def test_account_without_module_list_gets_defaults(signed):
    assert deps.decode_user(signed({"role": "user"})).modules == ["quotations", "leave", "tasks"]


def test_token_modules_kept_in_standard_order_and_unknown_dropped(signed):
    user = deps.decode_user(signed({"role": "user", "modules": ["leave", "inventory", "bogus"]}))
    assert user.modules == ["inventory", "leave"]


def test_admin_has_every_module(signed):
    assert deps.decode_user(signed({"role": "admin", "modules": []})).modules == list(deps.MODULE_KEYS)


def test_member_without_quotations_is_blocked_from_quotes():
    c, _ = make_client(modules=["inventory"])
    r = c.get("/api/v1/quotes")
    assert r.status_code == 403
    assert "access to this module" in r.json()["detail"]


def test_member_without_quotations_can_still_list_customers():
    c, _ = make_client(modules=["inventory"])
    assert c.get("/api/v1/customers").status_code == 200


def test_admin_reaches_quotes_without_explicit_modules():
    c, _ = make_client(role="admin", modules=[])
    assert c.get("/api/v1/quotes").status_code == 200


def test_admin_sets_member_modules():
    c, db = make_client(role="admin")
    db.auth.users = [FakeUser("u7", "stores@x.com", "Stores")]
    r = c.put("/api/v1/users/u7/modules", json={"modules": ["leave", "inventory"]})
    assert r.status_code == 200
    assert r.json()["modules"] == ["inventory", "leave"]
    assert db.auth.users[0].app_metadata == {"role": "user", "modules": ["inventory", "leave"]}
    listed = c.get("/api/v1/users").json()
    assert listed[0]["modules"] == ["inventory", "leave"]


def test_unknown_module_rejected():
    c, db = make_client(role="admin")
    db.auth.users = [FakeUser("u7", "stores@x.com")]
    r = c.put("/api/v1/users/u7/modules", json={"modules": ["payroll"]})
    assert r.status_code == 422


def test_set_modules_unknown_member_404():
    c, _ = make_client(role="admin")
    assert c.put("/api/v1/users/nope/modules", json={"modules": []}).status_code == 404


def test_non_admin_cannot_set_modules():
    c, db = make_client()
    db.auth.users = [FakeUser("u7", "stores@x.com")]
    assert c.put("/api/v1/users/u7/modules", json={"modules": ["inventory"]}).status_code == 403


def test_roles_preset_pick_tweak_and_reapply():
    c, db = make_client(role="admin")
    db.auth.users = [FakeUser("u7", "eng@x.com", "Ravi"), FakeUser("u8", "eng2@x.com", "Asha"),
                     FakeUser("u9", "boss@x.com", "Boss", role="admin")]
    # Admin edits the presets in Settings.
    roles = [{"name": "Engineer", "modules": ["tasks", "projects", "leave"]},
             {"name": " Project  manager ", "modules": ["projects", "dashboard"], "can_assign_tasks": True}]
    r = c.put("/api/v1/settings/roles", json={"value": roles})
    assert r.status_code == 200
    assert r.json()["value"][0]["modules"] == ["projects", "leave", "tasks"]  # MODULE_KEYS order
    assert r.json()["value"][1]["name"] == "Project manager"
    dup = [{"name": "Engineer"}, {"name": "engineer"}]
    assert c.put("/api/v1/settings/roles", json={"value": dup}).status_code == 422
    assert c.put("/api/v1/settings/roles", json={"value": [{"name": "X", "modules": ["payroll"]}]}).status_code == 422

    # Picking a role stores it; the modules sent are the (possibly tweaked) preset.
    r = c.put("/api/v1/users/u7/modules", json={"modules": ["projects", "leave", "tasks", "documents"], "job_role": "engineer"})
    assert r.json()["job_role"] == "engineer" and "documents" in r.json()["modules"]
    c.put("/api/v1/users/u8/modules", json={"modules": ["leave"], "job_role": "Engineer"})
    assert c.put("/api/v1/users/u8/modules", json={"modules": [], "job_role": "Pilot"}).status_code == 422

    # Re-applying the role resets both members to the preset; admins are untouched.
    db.auth.users[2].app_metadata["job_role"] = "Engineer"
    assert c.post("/api/v1/roles/apply", json={"name": "Engineer"}).json() == {"updated": 2}
    listed = {u["id"]: u for u in c.get("/api/v1/users").json()}
    assert listed["u7"]["modules"] == ["projects", "leave", "tasks"] and listed["u8"]["modules"] == ["projects", "leave", "tasks"]
    assert listed["u7"]["can_assign_tasks"] is False and listed["u9"]["role"] == "admin"
    assert c.post("/api/v1/roles/apply", json={"name": "Nobody"}).status_code == 404
    # Clearing the role keeps the modules.
    assert c.put("/api/v1/users/u7/modules", json={"modules": ["leave"], "job_role": ""}).json()["job_role"] == ""
