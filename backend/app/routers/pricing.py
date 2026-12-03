import re

from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile

from app.deps import CurrentUser, get_current_user, get_db
from app.schemas.pricing import PricingSaveIn, PricingSheet, TemplateIn
from app.services import pricing as svc
from app.services.pricing_excel import read_xlsx, write_xlsx
from app.services.quotes import fetch_quote

router = APIRouter(prefix="/api/v1", tags=["pricing"], dependencies=[Depends(get_current_user)])

MAX_BYTES = 10 * 1024 * 1024
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


@router.get("/quotes/{qid}/pricing")
def get_pricing(qid: str, db=Depends(get_db)):
    return svc.get_pricing(db, qid)


@router.put("/quotes/{qid}/pricing")
def save_pricing(qid: str, body: PricingSaveIn, db=Depends(get_db),
                 user: CurrentUser = Depends(get_current_user)):
    sheet = PricingSheet(**body.model_dump(exclude={"apply_price"}))
    return svc.save_pricing(db, qid, sheet, user.id, body.apply_price)


@router.get("/quotes/{qid}/pricing/xlsx")
def download_pricing(qid: str, db=Depends(get_db)):
    quote = fetch_quote(db, qid)
    sheet = PricingSheet(**svc.get_pricing(db, qid)["sheet"])
    name = re.sub(r"[^A-Za-z0-9 ._-]", "", f"Cost sheet {quote['ref_no'].replace('/', '-')}").strip()
    return Response(write_xlsx(sheet), media_type=XLSX,
                    headers={"Content-Disposition": f'attachment; filename="{name}.xlsx"'})


@router.post("/pricing/read")
async def read_upload(file: UploadFile = File(...)):
    """Read a cost sheet from Excel for review in the editor; nothing is saved."""
    content = await file.read(MAX_BYTES + 1)
    if len(content) > MAX_BYTES:
        raise HTTPException(400, "The file is larger than 10 MB.")
    sheet = read_xlsx(content)
    return {"sheet": sheet.model_dump(), "summary": svc.summary(sheet)}


@router.get("/pricing-templates")
def list_templates(db=Depends(get_db)):
    return svc.list_templates(db)


@router.get("/pricing-templates/{tid}")
def get_template(tid: str, db=Depends(get_db)):
    return svc.get_template(db, tid)


@router.post("/pricing-templates", status_code=201)
def save_template(body: TemplateIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.save_template(db, body, user.id)


@router.delete("/pricing-templates/{tid}", status_code=204)
def delete_template(tid: str, db=Depends(get_db)):
    svc.delete_template(db, tid)
