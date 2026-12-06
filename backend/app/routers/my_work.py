from fastapi import APIRouter, Depends

from app.deps import CurrentUser, get_current_user, get_db
from app.services import my_work as svc

# Every signed-in member: it only ever shows the caller's own work.
router = APIRouter(prefix="/api/v1/my-work", tags=["my work"])


@router.get("")
def my_work(db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.build(db, user)
