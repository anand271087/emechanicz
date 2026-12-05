from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import Response

from app.deps import get_db, require_admin
from app.schemas.leave import PersonIn
from app.services import people as svc

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

# Personal details (address, DOB, emergency contact): admins only.
router = APIRouter(prefix="/api/v1/people", tags=["people"], dependencies=[Depends(require_admin)])


@router.get("")
def list_people(db=Depends(get_db)):
    return svc.list_people(db)


@router.get("/template.xlsx")
def template():
    return Response(svc.template_xlsx(), media_type=XLSX,
                    headers={"Content-Disposition": 'attachment; filename="People list template.xlsx"'})


@router.get("/export.xlsx")
def export(db=Depends(get_db)):
    return Response(svc.export_xlsx(svc.list_people(db)), media_type=XLSX,
                    headers={"Content-Disposition": 'attachment; filename="People list.xlsx"'})


@router.post("/import")
async def import_people(file: UploadFile = File(...), mode: str = Form("merge"), db=Depends(get_db)):
    if mode not in ("merge", "overwrite"):
        raise HTTPException(422, "mode must be merge or overwrite")
    content = await file.read(5 * 1024 * 1024 + 1)
    if len(content) > 5 * 1024 * 1024:
        raise HTTPException(413, "The file is larger than 5 MB.")
    people, problems = svc.read_people(content, file.filename or "")
    return {**svc.import_people(db, people, overwrite=mode == "overwrite"), "problems": problems}


@router.post("", status_code=201)
def create(body: PersonIn, db=Depends(get_db)):
    return svc.create_person(db, body)


@router.put("/{pid}")
def update(pid: str, body: PersonIn, db=Depends(get_db)):
    return svc.update_person(db, pid, body)


@router.delete("/{pid}", status_code=204)
def delete(pid: str, db=Depends(get_db)):
    svc.delete_person(db, pid)
