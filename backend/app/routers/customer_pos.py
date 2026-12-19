from fastapi import APIRouter, Depends, File, UploadFile
from fastapi.responses import Response

from app.deps import CurrentUser, get_current_user, get_db
from app.schemas.customer_po import CustomerPoIn, CustomerPoStatusIn
from app.services import customer_pos as svc

router = APIRouter(prefix="/api/v1/customer-pos", tags=["customer POs"], dependencies=[Depends(get_current_user)])


@router.get("")
def list_customer_pos(search: str = "", status: str = "", customer_id: str = "", db=Depends(get_db)):
    return svc.list_customer_pos(db, search, status, customer_id)


@router.post("", status_code=201)
def create(body: CustomerPoIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.create(db, body, user.id)


@router.get("/{cid}")
def get(cid: str, db=Depends(get_db)):
    return svc.fetch(db, cid)


@router.put("/{cid}")
def update(cid: str, body: CustomerPoIn, db=Depends(get_db)):
    return svc.update(db, cid, body)


@router.patch("/{cid}/status")
def set_status(cid: str, body: CustomerPoStatusIn, db=Depends(get_db)):
    return svc.set_status(db, cid, body.status)


@router.delete("/{cid}", status_code=204)
def delete(cid: str, db=Depends(get_db)):
    svc.delete(db, cid)


@router.post("/{cid}/files", status_code=201)
async def upload(cid: str, files: list[UploadFile] = File(...), db=Depends(get_db),
                 user: CurrentUser = Depends(get_current_user)):
    """Any file type: PDF, Excel, Word, images, emails, zips. Up to 25 MB each."""
    for f in files:
        content = await f.read(svc.MAX_FILE_BYTES + 1)
        svc.add_file(db, cid, f.filename or "file", content, f.content_type, user.id)
    return svc.fetch(db, cid)


@router.get("/{cid}/files/{fid}")
def download(cid: str, fid: str, inline: bool = False, db=Depends(get_db)):
    meta, content = svc.read_file(db, cid, fid)
    how = "inline" if inline else "attachment"
    return Response(content, media_type=meta["content_type"],
                    headers={"Content-Disposition": f'{how}; filename="{meta["name"]}"'})


@router.delete("/{cid}/files/{fid}", status_code=204)
def delete_file(cid: str, fid: str, db=Depends(get_db)):
    svc.delete_file(db, cid, fid)
