from fastapi import APIRouter, Depends, HTTPException
from pydantic import TypeAdapter, ValidationError

from app.deps import MODULE_KEYS, CurrentUser, get_current_user, get_db, granted_modules, require_admin
from app.schemas.settings import SETTING_MODELS, RoleApplyIn, SettingIn, UserIn, UserModulesIn, UserNameIn
from app.services.users import member_name
from app.services.app_settings import set_setting

router = APIRouter(prefix="/api/v1", tags=["admin"])


@router.get("/me")
def me(user: CurrentUser = Depends(get_current_user)):
    return user


@router.get("/settings")
def read_settings(db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    rows = db.table("app_settings").select("*").execute().data
    return {r["key"]: r["value"] for r in rows}


@router.put("/settings/{key}")
def update_setting(key: str, body: SettingIn, db=Depends(get_db),
                   admin: CurrentUser = Depends(require_admin)):
    if key not in SETTING_MODELS:
        raise HTTPException(404, f"Unknown setting '{key}'")
    try:
        value = TypeAdapter(SETTING_MODELS[key]).validate_python(body.value)
    except ValidationError as e:
        raise HTTPException(422, e.errors(include_url=False, include_context=False))
    value = value.model_dump() if hasattr(value, "model_dump") else value
    set_setting(db, key, value)
    return {"key": key, "value": value}


def _user_out(u) -> dict:
    return {"id": u.id, "email": u.email, "name": member_name(u),
            "role": (u.app_metadata or {}).get("role", "user"),
            "modules": granted_modules(u.app_metadata),
            "can_assign_tasks": (u.app_metadata or {}).get("role") == "admin"
            or bool((u.app_metadata or {}).get("can_assign_tasks")),
            "job_role": (u.app_metadata or {}).get("job_role", ""),
            "created_at": str(u.created_at) if u.created_at else None,
            "last_sign_in_at": str(u.last_sign_in_at) if u.last_sign_in_at else None}


@router.get("/users")
def list_users(db=Depends(get_db), admin: CurrentUser = Depends(require_admin)):
    return [_user_out(u) for u in db.auth.admin.list_users()]


@router.post("/users", status_code=201)
def create_user(body: UserIn, db=Depends(get_db), admin: CurrentUser = Depends(require_admin)):
    try:
        res = db.auth.admin.create_user({"email": body.email, "password": body.password,
                                         "email_confirm": True,
                                         "app_metadata": {"role": body.role},
                                         "user_metadata": {"name": body.name.strip()}})
    except Exception as e:
        raise HTTPException(400, f"Could not create user: {e}")
    return _user_out(res.user)


@router.put("/users/{uid}")
def rename_user(uid: str, body: UserNameIn, db=Depends(get_db), admin: CurrentUser = Depends(require_admin)):
    if not any(u.id == uid for u in db.auth.admin.list_users()):
        raise HTTPException(404, "Team member not found")
    res = db.auth.admin.update_user_by_id(uid, {"user_metadata": {"name": body.name.strip()}})
    return _user_out(res.user)


@router.put("/users/{uid}/modules")
def set_user_modules(uid: str, body: UserModulesIn, db=Depends(get_db),
                     admin: CurrentUser = Depends(require_admin)):
    unknown = sorted(set(body.modules) - set(MODULE_KEYS))
    if unknown:
        raise HTTPException(422, f"Unknown module: {', '.join(unknown)}")
    user = next((u for u in db.auth.admin.list_users() if u.id == uid), None)
    if user is None:
        raise HTTPException(404, "Team member not found")
    meta = {**(user.app_metadata or {}), "modules": [k for k in MODULE_KEYS if k in body.modules]}
    if body.can_assign_tasks is not None:
        meta["can_assign_tasks"] = body.can_assign_tasks
    if body.job_role is not None:
        name = body.job_role.strip()
        if name and not _preset(db, name):
            raise HTTPException(422, f"No role called '{name}'")
        meta["job_role"] = name
    res = db.auth.admin.update_user_by_id(uid, {"app_metadata": meta})
    return _user_out(res.user)


def _roles(db) -> list[dict]:
    rows = db.table("app_settings").select("value").eq("key", "roles").execute().data
    return rows[0]["value"] if rows else []


def _preset(db, name: str) -> dict | None:
    return next((r for r in _roles(db) if r["name"].lower() == name.strip().lower()), None)


@router.post("/roles/apply")
def apply_role(body: RoleApplyIn, db=Depends(get_db), admin: CurrentUser = Depends(require_admin)):
    """Give everyone who has this role exactly the role's modules again (undoes their personal tweaks)."""
    preset = _preset(db, body.name)
    if preset is None:
        raise HTTPException(404, f"No role called '{body.name}'")
    changed = 0
    for u in db.auth.admin.list_users():
        meta = u.app_metadata or {}
        if meta.get("role") == "admin" or (meta.get("job_role") or "").lower() != preset["name"].lower():
            continue
        db.auth.admin.update_user_by_id(u.id, {"app_metadata": {
            **meta, "modules": [k for k in MODULE_KEYS if k in preset["modules"]],
            "can_assign_tasks": bool(preset.get("can_assign_tasks"))}})
        changed += 1
    return {"updated": changed}
