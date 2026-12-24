from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import Response

from app.deps import CurrentUser, get_current_user, get_db
from app.schemas.pursuit import ChecklistIn, HandlersIn, OutcomeIn, StatusIn, PursuitIn, PursuitNoteIn, QuoteLinkIn, RequirementsIn, StepIn
from app.services import pursuits as svc

router = APIRouter(prefix="/api/v1/pursuits", tags=["pursuit"], dependencies=[Depends(get_current_user)])


@router.get("")
def list_pursuits(status: str = "open", search: str = "", step: str = "", kind: str = "", db=Depends(get_db)):
    return svc.list_pursuits(db, status, search, step, kind)


@router.get("/options")
def options(db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    """Customers, recent quotations, the steps and the requirement questions, for the forms."""
    return svc.options(db, user)


@router.put("/checklist")
def save_checklist(body: ChecklistIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    if user.role != "admin":
        raise HTTPException(403, "Only an admin can change the requirement questions.")
    return svc.save_checklist(db, body)


@router.put("/handlers")
def save_handlers(body: HandlersIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    if user.role != "admin":
        raise HTTPException(403, "Only an admin can change the Handled from ETS names.")
    return svc.save_handlers(db, body)


@router.get("/price-check")
def price_check(q: str = "", db=Depends(get_db)):
    """What we paid on vendor POs and what is in stock, for parts matching q."""
    return svc.price_check(db, q)


@router.post("", status_code=201)
def create(body: PursuitIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.create(db, body, user)


@router.get("/{pid}")
def get(pid: str, db=Depends(get_db)):
    return svc.fetch(db, pid)


@router.patch("/{pid}/status")
def set_status(pid: str, body: StatusIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.set_status(db, pid, body, user)


@router.put("/{pid}")
def update(pid: str, body: PursuitIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.update(db, pid, body, user)


@router.delete("/{pid}", status_code=204)
def delete(pid: str, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    svc.delete(db, pid, user)


@router.put("/{pid}/requirements")
def requirements(pid: str, body: RequirementsIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.save_requirements(db, pid, body, user)


@router.put("/{pid}/steps/{key}")
def step(pid: str, key: str, body: StepIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.set_step(db, pid, key, body, user)


@router.post("/{pid}/generate-quote")
def generate_quote(pid: str, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.generate_quote(db, pid, user)


@router.put("/{pid}/quote")
def link_quote(pid: str, body: QuoteLinkIn, db=Depends(get_db)):
    return svc.link_quote(db, pid, body.quote_id)


@router.post("/{pid}/outcome")
def outcome(pid: str, body: OutcomeIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.set_outcome(db, pid, body, user)


@router.post("/{pid}/reopen")
def reopen(pid: str, db=Depends(get_db)):
    return svc.reopen(db, pid)


@router.post("/{pid}/notes", status_code=201)
def add_note(pid: str, body: PursuitNoteIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.add_note(db, pid, body, user)


@router.delete("/{pid}/notes/{nid}")
def delete_note(pid: str, nid: str, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.delete_note(db, pid, nid, user)


@router.post("/{pid}/files", status_code=201)
async def upload(pid: str, kind: str = "requirement", question: str = "", kinds: str = "", note: str = "",
                 files: list[UploadFile] = File(...), db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    """Requirement documents, concept drawings, BOMs or anything else, up to 50 MB each.
    `kinds` (comma-separated) tags a file with several kinds; `note` says what it is when one is "other"."""
    picked = [k.strip() for k in kinds.split(",") if k.strip()] or [kind]
    for f in files:
        svc.add_file(db, pid, f.filename or "file", await f.read(svc.MAX_FILE_BYTES + 1), f.content_type, user.id,
                     picked[0], question, kinds=picked, note=note)
    return svc.fetch(db, pid)


@router.get("/{pid}/files/{fid}")
def download(pid: str, fid: str, inline: bool = False, db=Depends(get_db)):
    meta, content = svc.read_file(db, pid, fid)
    how = "inline" if inline else "attachment"
    return Response(content, media_type=meta["content_type"],
                    headers={"Content-Disposition": f'{how}; filename="{meta["name"]}"'})


@router.delete("/{pid}/files/{fid}", status_code=204)
def delete_file(pid: str, fid: str, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    svc.delete_file(db, pid, fid, user)
