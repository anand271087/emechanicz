from typing import Literal

from fastapi import APIRouter, Depends, File, Response, UploadFile

from app.deps import CurrentUser, get_current_user, get_db
from app.schemas.machine_job import JobIn, JobNoteIn, JobStatusIn, MaterialsIn, StockCountsIn, WorkStatusIn
from app.services import machine_jobs as svc

# Open to every signed-in member: anyone can raise a CNC or lathe job. Every job, and changing where it
# stands, is for the manufacturing team (module "manufacturing") and admins; checked in the service.
router = APIRouter(prefix="/api/v1/manufacturing", tags=["manufacturing"])


@router.get("/me")
def me(db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.me(db, user)


@router.put("/materials/stock")
def count_materials(body: StockCountsIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    """The inventory lead's weekly count of the materials on hand (admins and members with inventory access)."""
    return svc.count_materials(db, body.counts, user)


@router.put("/materials")
def save_materials(body: MaterialsIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    """The boards and raw materials to pick from (manufacturing team and admins)."""
    return svc.save_materials(db, body.materials, user)


@router.get("/jobs")
def list_jobs(machine: str, scope: str = "mine", status: str = "", project_id: str = "", db=Depends(get_db),
              user: CurrentUser = Depends(get_current_user)):
    return svc.list_jobs(db, user, machine, scope, status, project_id)


@router.post("/jobs", status_code=201)
def create(body: JobIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.create(db, body, user)


@router.get("/jobs/{jid}")
def fetch(jid: str, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.fetch(db, jid, user)


@router.put("/jobs/{jid}")
def update(jid: str, body: JobIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.update(db, jid, body, user)


@router.delete("/jobs/{jid}", status_code=204)
def delete(jid: str, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    svc.delete(db, jid, user)


@router.put("/jobs/{jid}/work-status")
def set_work_status(jid: str, body: WorkStatusIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    """The machinist's own status: not_started / in_progress / completed."""
    return svc.set_work_status(db, jid, body.work_status, user)


@router.post("/jobs/{jid}/status")
def set_status(jid: str, body: JobStatusIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.set_status(db, jid, body, user)


@router.post("/jobs/{jid}/notes", status_code=201)
def add_note(jid: str, body: JobNoteIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.add_note(db, jid, body, user)


@router.delete("/jobs/{jid}/notes/{nid}")
def delete_note(jid: str, nid: str, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.delete_note(db, jid, nid, user)


@router.post("/jobs/{jid}/files", status_code=201)
async def upload(jid: str, files: list[UploadFile] = File(...), kind: Literal["program", "drawing", "other"] = "other",
                 db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    """CNC programs, drawings, CAD files of any type, up to 50 MB each. kind: program (CNC), drawing (lathe) or other."""
    for f in files:
        svc.add_file(db, jid, f.filename or "file", await f.read(svc.MAX_FILE_BYTES + 1), f.content_type, user, kind)
    return svc.fetch(db, jid, user)


@router.get("/jobs/{jid}/files/{fid}")
def download(jid: str, fid: str, inline: bool = False, db=Depends(get_db),
             user: CurrentUser = Depends(get_current_user)):
    meta, content = svc.read_file(db, jid, fid, user)
    how = "inline" if inline else "attachment"
    return Response(content, media_type=meta["content_type"],
                    headers={"Content-Disposition": f'{how}; filename="{meta["name"]}"'})


@router.delete("/jobs/{jid}/files/{fid}")
def delete_file(jid: str, fid: str, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.delete_file(db, jid, fid, user)
