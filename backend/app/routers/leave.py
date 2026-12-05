from datetime import date

from fastapi import APIRouter, Depends, HTTPException

from app.deps import CurrentUser, get_current_user, get_db, require_admin
from app.schemas.leave import LeaveDecisionIn, LeaveIn
from app.services import leave as svc

router = APIRouter(prefix="/api/v1/leave", tags=["leave"], dependencies=[Depends(get_current_user)])


@router.get("/me")
def me(db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    """My People record, balances this financial year, and the leave rules."""
    return svc.me(db, user)


@router.get("/people")
def people_options(db=Depends(get_db), admin: CurrentUser = Depends(require_admin)):
    """Names to apply for, for admins."""
    return [{"id": p["id"], "name": p["name"], "team": p["team"]}
            for p in db.table("people").select("id, name, team, active").order("name").execute().data if p["active"]]


@router.get("/balances/{person_id}")
def balances(person_id: str, fy: str | None = None, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    me = svc.my_person(db, user)
    if user.role != "admin" and (me is None or me["id"] != person_id):
        raise HTTPException(403, "You can see only your own balances.")
    return svc.balances(db, person_id, fy)


@router.get("/calendar")
def calendar(start: date, end: date, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    if (end - start).days > 100:
        raise HTTPException(422, "Ask for at most about three months at a time.")
    return svc.calendar(db, user, start, end)


@router.get("/requests")
def list_requests(status: str = "", person_id: str = "", db=Depends(get_db),
                  user: CurrentUser = Depends(get_current_user)):
    return svc.list_requests(db, user, status, person_id)


@router.post("/requests", status_code=201)
def apply(body: LeaveIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.apply(db, body, user)


@router.post("/requests/{lid}/decide")
def decide(lid: str, body: LeaveDecisionIn, db=Depends(get_db), admin: CurrentUser = Depends(require_admin)):
    return svc.decide(db, lid, body, admin)


@router.post("/requests/{lid}/cancel")
def cancel(lid: str, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.cancel(db, lid, user)
