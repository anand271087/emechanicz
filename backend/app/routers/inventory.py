from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel

from app.deps import CurrentUser, get_current_user, get_db
from app.schemas.inventory import IssueRequestIn, StockItemIn, StockMoveIn
from app.services import inventory as svc

router = APIRouter(prefix="/api/v1/inventory", tags=["inventory"])
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


class ImportSaveIn(BaseModel):
    rows: list[dict]
    set_stock: bool = False


@router.get("/items")
def list_items(search: str = "", category: str = "", state: str = "", db=Depends(get_db)):
    return svc.list_items(db, search, category, state)


@router.get("/options")
def form_options(db=Depends(get_db)):
    return svc.form_options(db)


@router.get("/template.xlsx")
def template():
    return Response(svc.template_xlsx(), media_type=XLSX,
                    headers={"Content-Disposition": 'attachment; filename="Stock items template.xlsx"'})


STATE_NAMES = {"attention": "Needs buying", "low": "Running low", "out": "Out of stock", "inactive": "Inactive"}


@router.get("/export.xlsx")
def export(search: str = "", category: str = "", state: str = "", db=Depends(get_db)):
    """The items shown for the list's filters (show / category / search); all active items when none is set."""
    parts = [STATE_NAMES.get(state, ""), svc.safe_name(category) if category.strip() else "", svc.safe_name(search) if search.strip() else ""]
    name = " - ".join(["Stock", *[p for p in parts if p]])
    return Response(svc.export_xlsx(db, search, category, state), media_type=XLSX,
                    headers={"Content-Disposition": f'attachment; filename="{name}.xlsx"'})


@router.post("/import/read")
async def import_read(file: UploadFile = File(...)):
    content = await file.read(5 * 1024 * 1024 + 1)
    if len(content) > 5 * 1024 * 1024:
        raise HTTPException(413, "The file is larger than 5 MB.")
    return svc.read_file(content, file.filename or "")


@router.post("/import/save")
def import_save(body: ImportSaveIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.import_items(db, body.rows, body.set_stock, user)


@router.post("/items", status_code=201)
def create_item(body: StockItemIn, db=Depends(get_db)):
    return svc.create_item(db, body)


@router.get("/items/{iid}")
def fetch_item(iid: str, db=Depends(get_db)):
    return svc.fetch_item(db, iid)


@router.put("/items/{iid}")
def update_item(iid: str, body: StockItemIn, db=Depends(get_db)):
    return svc.update_item(db, iid, body)


@router.delete("/items/{iid}", status_code=204)
def delete_item(iid: str, db=Depends(get_db)):
    svc.delete_item(db, iid)


@router.post("/moves", status_code=201)
def add_move(body: StockMoveIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.add_move(db, body, user)


@router.delete("/moves/{mid}")
def delete_move(mid: str, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.delete_move(db, mid, user)


@router.post("/requests/{rid}/issue")
def issue_request(rid: str, body: IssueRequestIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    """Fill a material request from stock."""
    return svc.issue_request(db, rid, body, user)


# Item names for pickers on PO receipts, DC lines and the project page: any signed-in member.
options_router = APIRouter(prefix="/api/v1/stock-options", tags=["inventory"])


@options_router.get("")
def stock_options(db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.options(db)


@router.post("/items/{iid}/images", status_code=201)
async def upload_images(iid: str, files: list[UploadFile] = File(...), db=Depends(get_db),
                        user: CurrentUser = Depends(get_current_user)):
    """Photos of the part (JPG, PNG, WebP, GIF), up to 10 MB each."""
    for f in files:
        svc.add_image(db, iid, f.filename or "photo", await f.read(svc.MAX_IMAGE_BYTES + 1), user)
    return svc.fetch_item(db, iid)


@router.get("/items/{iid}/images/{img_id}")
def get_image(iid: str, img_id: str, thumb: bool = False, download: bool = False, db=Depends(get_db)):
    meta, content = svc.read_image(db, iid, img_id, thumb)
    how = "attachment" if download else "inline"
    return Response(content, media_type=meta["content_type"],
                    headers={"Content-Disposition": f'{how}; filename="{meta["name"]}"', "Cache-Control": "private, max-age=86400"})


@router.delete("/items/{iid}/images/{img_id}")
def delete_image(iid: str, img_id: str, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.delete_image(db, iid, img_id, user)


@options_router.get("/{iid}/images/{img_id}")
def stock_option_image(iid: str, img_id: str, thumb: bool = False, download: bool = False, db=Depends(get_db),
                       user: CurrentUser = Depends(get_current_user)):
    """A stock item's photo for the pickers, to any signed-in member (the same as the Inventory route)."""
    return get_image(iid, img_id, thumb, download, db)
