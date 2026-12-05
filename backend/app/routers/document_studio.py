from typing import Literal

from fastapi import APIRouter, Depends, File, Form, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field

from app.deps import CurrentUser, get_current_user, get_db, require_admin
from app.services import documents_store as svc

router = APIRouter(prefix="/api/v1/document-studio", tags=["document studio"], dependencies=[Depends(get_current_user)])


class FolderIn(BaseModel):
    area: Literal["standard", "program"] = "program"
    name: str = ""
    customer_id: str | None = None
    notes: str = ""


class DocumentEdit(BaseModel):
    description: str = Field("", max_length=500)


@router.get("/folders")
def folders(area: Literal["standard", "program"] = "program", db=Depends(get_db)):
    return svc.list_folders(db, area)


@router.post("/folders", status_code=201)
def create_folder(body: FolderIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.create_folder(db, body.name, body.customer_id, body.notes, user.id, body.area)


@router.get("/folders/{fid}/zip")
def folder_zip(fid: str, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    """All files of a folder in one zip."""
    name, content = svc.folder_zip(db, fid, user)
    return Response(content, media_type="application/zip", headers={"Content-Disposition": f'attachment; filename="{name}"'})


@router.get("/activity")
def activity(area: str = "", folder_id: str = "", document_id: str = "", db=Depends(get_db),
             admin: CurrentUser = Depends(require_admin)):
    """Who uploaded, opened, downloaded or deleted files, newest first (admins only)."""
    return svc.activity(db, area, folder_id, document_id)


@router.get("/activity/summary")
def activity_summary(period: Literal["month", "quarter", "year"] = "month", area: str = "", db=Depends(get_db),
                     admin: CurrentUser = Depends(require_admin)):
    return svc.summary(db, period, area)


@router.put("/folders/{fid}")
def rename_folder(fid: str, body: FolderIn, db=Depends(get_db)):
    return svc.rename_folder(db, fid, body.name, body.notes)


@router.delete("/folders/{fid}", status_code=204)
def delete_folder(fid: str, db=Depends(get_db)):
    svc.delete_folder(db, fid)


@router.get("/documents")
def documents(area: Literal["standard", "program"], folder_id: str = "", search: str = "", db=Depends(get_db)):
    return svc.list_documents(db, area, folder_id, search)


@router.post("/documents", status_code=201)
async def upload(area: Literal["standard", "program"] = Form(...), folder_id: str = Form(""),
                 description: str = Form(""), files: list[UploadFile] = File(...), db=Depends(get_db),
                 user: CurrentUser = Depends(get_current_user)):
    """Standard documents: Word or PDF. Program files: any type, into a customer folder. Up to 50 MB each."""
    out = []
    for f in files:
        content = await f.read(svc.MAX_FILE_BYTES + 1)
        out.append(svc.add_document(db, area, folder_id or None, f.filename or "file", content, f.content_type,
                                    description, user))
    return out


@router.get("/documents/{did}")
def download(did: str, inline: bool = False, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    meta, content = svc.read_document(db, did, user, inline)
    how = "inline" if inline else "attachment"
    return Response(content, media_type=meta["content_type"],
                    headers={"Content-Disposition": f'{how}; filename="{meta["name"]}"'})


@router.put("/documents/{did}")
def edit(did: str, body: DocumentEdit, db=Depends(get_db)):
    return svc.update_document(db, did, body.description)


@router.delete("/documents/{did}", status_code=204)
def delete(did: str, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    svc.delete_document(db, did, user)
