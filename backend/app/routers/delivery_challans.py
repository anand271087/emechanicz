from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, File, Form, Query, Request, UploadFile
from fastapi.responses import HTMLResponse, Response
from pydantic import BaseModel

from app.deps import CurrentUser, get_current_user, get_db
from app.schemas.delivery_challan import DcFileEdit, DeliveryChallanIn
from app.services import delivery_challans as svc
from app.services.dc_document import dc_company, dc_file_name, dc_pdf, render_dc_html

router = APIRouter(prefix="/api/v1/delivery-challans", tags=["delivery challans"], dependencies=[Depends(get_current_user)])


class ReturnedIn(BaseModel):
    returned_on: date | None = None


def _static(request: Request) -> str:
    scheme = request.headers.get("x-forwarded-proto", request.url.scheme).split(",")[0].strip()
    host = request.headers.get("x-forwarded-host", request.url.netloc)
    return f"{scheme}://{host}/static"


@router.get("/next-no")
def next_no(direction: Literal["outward", "inward"], on: date | None = Query(None, alias="date"), db=Depends(get_db)):
    return {"dc_no": svc.suggest_dc_no(db, direction, on)}


@router.get("")
def list_dcs(direction: str = "", search: str = "", dc_type: str = "", customer_id: str = "", return_status: str = "",
             db=Depends(get_db)):
    return svc.list_dcs(db, direction, search, dc_type, customer_id, return_status)


@router.post("", status_code=201)
def create(body: DeliveryChallanIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.create_dc(db, body, user.id)


@router.post("/preview")
def preview(body: DeliveryChallanIn, request: Request, format: str = "pdf", db=Depends(get_db)):
    """The challan as it will print, from the unsaved form."""
    dc = svc._shape({**svc._row(db, body), "id": "", "dc_items": svc._items(body), "dc_files": []})
    if format == "html":
        return HTMLResponse(render_dc_html(dc, dc_company(db), _static(request)))
    return Response(dc_pdf(dc, dc_company(db)), media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="{dc_file_name(dc)}"'})


@router.get("/{did}")
def get(did: str, db=Depends(get_db)):
    return svc.fetch_dc(db, did)


@router.put("/{did}")
def update(did: str, body: DeliveryChallanIn, db=Depends(get_db)):
    return svc.update_dc(db, did, body)


@router.delete("/{did}", status_code=204)
def delete(did: str, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    svc.delete_dc(db, did, user)


@router.post("/{did}/duplicate", status_code=201)
def duplicate(did: str, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.duplicate_dc(db, did, user.id)


@router.put("/{did}/returned")
def returned(did: str, body: ReturnedIn, db=Depends(get_db)):
    return svc.set_returned(db, did, body.returned_on)


@router.get("/{did}/html", response_class=HTMLResponse)
def html(did: str, request: Request, db=Depends(get_db)):
    return render_dc_html(svc.fetch_dc(db, did), dc_company(db), _static(request))


@router.get("/{did}/pdf")
def pdf(did: str, db=Depends(get_db)):
    dc = svc.fetch_dc(db, did)
    return Response(dc_pdf(dc, dc_company(db)), media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="{dc_file_name(dc)}"'})


@router.post("/{did}/files", status_code=201)
async def upload(did: str, files: list[UploadFile] = File(...), captions: list[str] = Form([]), db=Depends(get_db),
                 user: CurrentUser = Depends(get_current_user)):
    """Reference files (images, documents), indexed 1, 2, 3… in upload order. One caption per file, optional."""
    for i, f in enumerate(files):
        svc.add_file(db, did, f.filename or "file", await f.read(svc.MAX_FILE_BYTES + 1), f.content_type,
                     captions[i] if i < len(captions) else "", user.id)
    return svc.fetch_dc(db, did)


@router.get("/{did}/files/{fid}")
def download(did: str, fid: str, inline: bool = False, db=Depends(get_db)):
    meta, content = svc.read_file(db, did, fid)
    how = "inline" if inline else "attachment"
    return Response(content, media_type=meta["content_type"],
                    headers={"Content-Disposition": f'{how}; filename="{meta["name"]}"'})


@router.put("/{did}/files/{fid}")
def caption(did: str, fid: str, body: DcFileEdit, db=Depends(get_db)):
    return svc.caption_file(db, did, fid, body.caption)


@router.delete("/{did}/files/{fid}")
def delete_file(did: str, fid: str, db=Depends(get_db)):
    return svc.delete_file(db, did, fid)
