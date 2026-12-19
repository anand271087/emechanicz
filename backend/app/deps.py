from functools import lru_cache

import jwt
from fastapi import Depends, Header, HTTPException
from pydantic import BaseModel
from supabase import Client, create_client

from app.config import settings


ROLES = ("admin", "user")

# Modules an admin can grant per team member. Admins can use every module.
# Keep in step with `key` in frontend/src/modules/registry.tsx.
MODULE_KEYS = ("quotations", "pursuits", "purchase_orders", "customer_pos", "inventory", "delivery_challans", "manufacturing",
               "documents", "subvendor_projects", "projects", "leave", "tasks", "dashboard")
# Accounts made before per-module access existed were sales staff: they keep quotations.
# Leave and daily tasks are for everyone.
DEFAULT_MODULES = ["quotations", "leave", "tasks"]


def granted_modules(app_metadata: dict | None) -> list[str]:
    """Modules stored on an account, in MODULE_KEYS order; DEFAULT_MODULES if never set."""
    meta = app_metadata or {}
    if meta.get("role") == "admin":
        return list(MODULE_KEYS)
    stored = meta.get("modules")
    if not isinstance(stored, list):
        return list(DEFAULT_MODULES)
    return [k for k in MODULE_KEYS if k in stored]


class CurrentUser(BaseModel):
    id: str
    email: str = ""
    role: str = "user"
    modules: list[str] = DEFAULT_MODULES
    # Admins, and members an admin ticked "Can assign tasks" for (app_metadata.can_assign_tasks).
    can_assign_tasks: bool = False


@lru_cache
def get_db() -> Client:
    return create_client(settings.supabase_url, settings.supabase_service_role_key)


@lru_cache
def _jwks_client() -> jwt.PyJWKClient:
    return jwt.PyJWKClient(f"{settings.supabase_url}/auth/v1/.well-known/jwks.json")


def _signing_key(token: str):
    return _jwks_client().get_signing_key_from_jwt(token).key


def decode_user(token: str) -> CurrentUser:
    try:
        claims = jwt.decode(token, _signing_key(token), algorithms=["ES256"],
                            audience="authenticated")
    except jwt.PyJWTError as e:
        raise HTTPException(401, f"Invalid token: {e}")
    # Only accounts created by an admin carry a role; self sign-ups via the public key do not.
    role = (claims.get("app_metadata") or {}).get("role")
    if role not in ROLES:
        raise HTTPException(403, "This account hasn't been given access. Ask your admin to add you.")
    meta = claims.get("app_metadata") or {}
    return CurrentUser(id=claims["sub"], email=claims.get("email", ""), role=role, modules=granted_modules(meta),
                       can_assign_tasks=role == "admin" or bool(meta.get("can_assign_tasks")))


def get_current_user(authorization: str = Header("")) -> CurrentUser:
    if not authorization.startswith("Bearer "):
        raise HTTPException(401, "Missing bearer token")
    return decode_user(authorization.removeprefix("Bearer "))


def require_admin(user: CurrentUser = Depends(get_current_user)) -> CurrentUser:
    if user.role != "admin":
        raise HTTPException(403, "Admin only")
    return user


def require_module(key: str):
    """Dependency that lets through admins and members granted module `key`."""
    assert key in MODULE_KEYS, key

    def check(user: CurrentUser = Depends(get_current_user)) -> CurrentUser:
        if user.role != "admin" and key not in user.modules:
            raise HTTPException(403, "You don't have access to this module. Ask your admin.")
        return user
    return check
