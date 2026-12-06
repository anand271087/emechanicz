from datetime import date

from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile

from app.deps import CurrentUser, get_current_user, get_db, require_admin
from app.schemas.project import ProjectImportIn, ProjectIn, StageUpdateIn
from app.services import inventory
from app.services import project_import as imp
from app.services import projects as svc

router = APIRouter(prefix="/api/v1/projects", tags=["projects"])
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


@router.get("")
def list_projects(search: str = "", status: str = "", customer_id: str = "", person_id: str = "", stage: str = "",
                  db=Depends(get_db)):
    return svc.list_projects(db, search, status, customer_id, person_id, stage)


@router.get("/options")
def options(db=Depends(get_db)):
    """Customers, customer POs, people and the stage template, for the project form."""
    return svc.options(db)


@router.get("/resources")
def resources(start: date, end: date, db=Depends(get_db)):
    """Each person and the project stages they're on between start and end."""
    if end < start:
        raise HTTPException(422, "The end is before the start.")
    if (end - start).days > 92:
        raise HTTPException(422, "Ask for at most about three months at a time.")
    return svc.resources(db, start, end)


@router.get("/template.xlsx")
def template(db=Depends(get_db)):
    return Response(imp.template_xlsx(db), media_type=XLSX,
                    headers={"Content-Disposition": 'attachment; filename="Project list template.xlsx"'})


@router.post("/import/read")
async def import_read(file: UploadFile = File(...), db=Depends(get_db)):
    """What the sheet holds, row by row, with customers and customer POs matched where they're saved."""
    content = await file.read(10 * 1024 * 1024 + 1)
    if len(content) > 10 * 1024 * 1024:
        raise HTTPException(413, "The file is larger than 10 MB.")
    return {"rows": imp.read_sheet(db, content, file.filename or "")}


@router.post("/import/save")
def import_save(body: ProjectImportIn, db=Depends(get_db), user: CurrentUser = Depends(require_admin)):
    return imp.save(db, body.rows, user.id)


@router.get("/{pid}")
def get_project(pid: str, db=Depends(get_db)):
    return svc.fetch(db, pid)


@router.get("/{pid}/materials")
def project_materials(pid: str, db=Depends(get_db)):
    """Stock issued to the project and its material requests."""
    svc.fetch(db, pid)
    return inventory.project_materials(db, pid)


@router.post("", status_code=201)
def create(body: ProjectIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.create(db, body, user.id)


@router.put("/{pid}")
def update(pid: str, body: ProjectIn, db=Depends(get_db)):
    return svc.update(db, pid, body)


@router.patch("/{pid}/stages/{sid}")
def update_stage(pid: str, sid: str, body: StageUpdateIn, db=Depends(get_db)):
    return svc.update_stage(db, pid, sid, body)


@router.delete("/{pid}", status_code=204)
def delete(pid: str, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    svc.delete(db, pid, user)
