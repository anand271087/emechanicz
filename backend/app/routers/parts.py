from fastapi import APIRouter, Depends, File, HTTPException, UploadFile

from app.deps import get_current_user, get_db
from app.services import parts
from app.services.bom_reader import read_bom

MAX_BYTES = 5 * 1024 * 1024
router = APIRouter(prefix="/api/v1", tags=["parts and BOM"], dependencies=[Depends(get_current_user)])


@router.get("/parts")
def suggest(q: str = "", db=Depends(get_db)):
    return parts.suggest(db, q)


@router.get("/parts/categories")
def categories(db=Depends(get_db)):
    return parts.categories(db)


@router.post("/bom/read")
async def read(file: UploadFile = File(...)):
    content = await file.read(MAX_BYTES + 1)
    if len(content) > MAX_BYTES:
        raise HTTPException(413, "The file is larger than 5 MB.")
    try:
        return read_bom(file.filename or "", content)
    except ValueError as e:
        raise HTTPException(400, str(e))
