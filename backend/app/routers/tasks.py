from datetime import date

from fastapi import APIRouter, Depends, HTTPException

from app.deps import CurrentUser, get_current_user, get_db
from app.schemas.task import TaskDoneIn, TaskIn, TaskLogIn
from app.services import tasks as svc

router = APIRouter(prefix="/api/v1/tasks", tags=["tasks"])


@router.get("/me")
def me(db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    """Who I am, whether I can give tasks, and the people and open projects to pick from."""
    return svc.me(db, user)


@router.get("")
def list_tasks(start: date, end: date, person_id: str = "", db=Depends(get_db),
               user: CurrentUser = Depends(get_current_user)):
    return svc.list_tasks(db, user, start, end, person_id)


@router.get("/entries")
def entries(on: date, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    """Who has and hasn't logged their day (managers)."""
    if not user.can_assign_tasks:
        raise HTTPException(403, "Only managers see everyone's entries.")
    return svc.entries(db, on)


@router.post("", status_code=201)
def create(body: TaskIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.create(db, body, user)


@router.put("/{tid}")
def update(tid: str, body: TaskIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.update(db, tid, body, user)


@router.delete("/{tid}", status_code=204)
def delete(tid: str, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    svc.delete(db, tid, user)


@router.post("/{tid}/done")
def done(tid: str, body: TaskDoneIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.set_done(db, tid, body, user)


@router.put("/{tid}/logs")
def log_hours(tid: str, body: TaskLogIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.log_hours(db, tid, body, user)
