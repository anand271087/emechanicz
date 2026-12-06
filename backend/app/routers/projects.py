from datetime import date

from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile

from app.deps import CurrentUser, get_current_user, get_db, require_admin
from app.schemas.project import CurrentStageIn, ProjectImportIn, ProjectIn, ProjectPatchIn, StageUpdateIn
from app.services import customer_pos as cpo_svc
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


@router.post("/{pid}/po-files", status_code=201)
async def upload_po_files(pid: str, files: list[UploadFile] = File(...), db=Depends(get_db),
                          user: CurrentUser = Depends(get_current_user)):
    """The customer's PO (any file type, 25 MB each), stored on the project's customer PO."""
    for f in files:
        content = await f.read(cpo_svc.MAX_FILE_BYTES + 1)
        svc.add_po_file(db, pid, f.filename or "file", content, f.content_type, user.id)
    return svc.fetch(db, pid)


@router.get("/{pid}/po-files/{fid}")
def download_po_file(pid: str, fid: str, inline: bool = False, db=Depends(get_db)):
    meta, content = svc.read_po_file(db, pid, fid)
    how = "inline" if inline else "attachment"
    return Response(content, media_type=meta["content_type"],
                    headers={"Content-Disposition": f'{how}; filename="{meta["name"]}"'})


@router.delete("/{pid}/po-files/{fid}", status_code=204)
def delete_po_file(pid: str, fid: str, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    svc.delete_po_file(db, pid, fid, user)


@router.post("", status_code=201)
def create(body: ProjectIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.create(db, body, user.id)


@router.put("/{pid}")
def update(pid: str, body: ProjectIn, db=Depends(get_db)):
    return svc.update(db, pid, body)


@router.patch("/{pid}/stages/{sid}")
def update_stage(pid: str, sid: str, body: StageUpdateIn, db=Depends(get_db)):
    return svc.update_stage(db, pid, sid, body)


@router.patch("/{pid}")
def patch_project(pid: str, body: ProjectPatchIn, db=Depends(get_db)):
    """Quick edit from the list: title, customer, PO received date."""
    return svc.patch(db, pid, body)


@router.put("/{pid}/current-stage")
def set_current_stage(pid: str, body: CurrentStageIn, db=Depends(get_db)):
    """Pick the stage the project is at now (stage_id null = all stages done)."""
    return svc.set_current_stage(db, pid, body.stage_id or None)


@router.delete("/{pid}", status_code=204)
def delete(pid: str, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    svc.delete(db, pid, user)
