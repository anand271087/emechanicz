from fastapi import APIRouter, Depends

from app.deps import CurrentUser, get_current_user, get_db
from app.schemas.material_request import MrIn, MrStatusIn, MrUpdateIn
from app.services import material_requests as svc

# Open to every signed-in member: anyone can ask for material. Everyone's list is for buyers only.
router = APIRouter(prefix="/api/v1/material-requests", tags=["material requests"])


@router.get("/me")
def me(db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.me(db, user)


@router.get("")
def list_requests(scope: str = "mine", status: str = "", project_id: str = "", db=Depends(get_db),
                  user: CurrentUser = Depends(get_current_user)):
    return svc.list_requests(db, user, scope, status, project_id)


@router.post("", status_code=201)
def create(body: MrIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.create(db, body, user)


@router.put("/{rid}")
def update(rid: str, body: MrUpdateIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.update(db, rid, body, user)


@router.delete("/{rid}", status_code=204)
def delete(rid: str, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    svc.delete(db, rid, user)


@router.post("/{rid}/status")
def set_status(rid: str, body: MrStatusIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.set_status(db, rid, body, user)
