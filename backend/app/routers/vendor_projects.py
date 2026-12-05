from fastapi import APIRouter, Depends, File, UploadFile
from fastapi.responses import Response

from app.deps import CurrentUser, get_current_user, get_db
from app.schemas.vendor_project import VendorProjectIn, VpNoteIn
from app.services import vendor_projects as svc

router = APIRouter(prefix="/api/v1/vendor-projects", tags=["vendor projects"],
                   dependencies=[Depends(get_current_user)])


@router.get("")
def list_projects(search: str = "", status: str = "", vendor_id: str = "", customer_id: str = "",
                  db=Depends(get_db)):
    return svc.list_projects(db, search, status, vendor_id, customer_id)


@router.get("/options")
def options(db=Depends(get_db)):
    """Vendors and customer POs to pick from."""
    return svc.options(db)


@router.post("", status_code=201)
def create(body: VendorProjectIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.create(db, body, user.id)


@router.get("/{pid}")
def get(pid: str, db=Depends(get_db)):
    return svc.fetch(db, pid)


@router.put("/{pid}")
def update(pid: str, body: VendorProjectIn, db=Depends(get_db)):
    return svc.update(db, pid, body)


@router.delete("/{pid}", status_code=204)
def delete(pid: str, db=Depends(get_db)):
    svc.delete(db, pid)


@router.post("/{pid}/notes", status_code=201)
def add_note(pid: str, body: VpNoteIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.add_note(db, pid, body, user.id)


@router.delete("/{pid}/notes/{nid}")
def delete_note(pid: str, nid: str, db=Depends(get_db)):
    return svc.delete_note(db, pid, nid)


@router.post("/{pid}/files", status_code=201)
async def upload(pid: str, files: list[UploadFile] = File(...), db=Depends(get_db),
                 user: CurrentUser = Depends(get_current_user)):
    """Designs and drawings of any type (PDF, DWG, STEP, images, zips), up to 50 MB each."""
    for f in files:
        svc.add_file(db, pid, f.filename or "file", await f.read(svc.MAX_FILE_BYTES + 1), f.content_type, user.id)
    return svc.fetch(db, pid)


@router.get("/{pid}/files/{fid}")
def download(pid: str, fid: str, inline: bool = False, db=Depends(get_db)):
    meta, content = svc.read_file(db, pid, fid)
    how = "inline" if inline else "attachment"
    return Response(content, media_type=meta["content_type"],
                    headers={"Content-Disposition": f'{how}; filename="{meta["name"]}"'})


@router.delete("/{pid}/files/{fid}", status_code=204)
def delete_file(pid: str, fid: str, db=Depends(get_db)):
    svc.delete_file(db, pid, fid)
