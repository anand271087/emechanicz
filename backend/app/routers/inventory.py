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


@router.get("/export.xlsx")
def export(db=Depends(get_db)):
    return Response(svc.export_xlsx(db), media_type=XLSX, headers={"Content-Disposition": 'attachment; filename="Stock.xlsx"'})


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
