from datetime import date

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import HTMLResponse, Response

from app.deps import CurrentUser, get_current_user, get_db, require_admin
from app.schemas.email import SendEmailIn
from app.schemas.purchase_order import PaymentIn, PoImportIn, PurchaseOrderIn, ReceiptIn, VendorIn
from app.services import po_import
from app.services import purchase_orders as svc
from app.services.customer_pos import MAX_FILE_BYTES, options as customer_po_choices
from app.services.vendor_import import export_xlsx, import_vendors, read_vendors, template_xlsx
from app.services.mailer import MailError, MailNotConfigured, send_mail
from app.services.po_document import po_company, po_file_name, po_pdf, render_po_html

router = APIRouter(prefix="/api/v1", tags=["purchase orders"], dependencies=[Depends(get_current_user)])


# ---- vendors ----------------------------------------------------------------------------------

@router.get("/vendors")
def list_vendors(search: str = "", db=Depends(get_db)):
    return svc.list_vendors(db, search)


@router.get("/vendors/template.xlsx")
def vendor_template():
    return Response(template_xlsx(), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": 'attachment; filename="Vendor list template.xlsx"'})


@router.get("/vendors/export.xlsx")
def vendor_export(db=Depends(get_db)):
    return Response(export_xlsx(svc.list_vendors(db)),
                    media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": 'attachment; filename="Vendor list.xlsx"'})


@router.post("/vendors/import")
async def vendor_import(file: UploadFile = File(...), mode: str = Form("merge"), db=Depends(get_db)):
    """Vendor details from Excel/CSV: new names are added. Saved ones get the details the file fills in, or with
    mode=overwrite every column the file has (blank cells empty the detail)."""
    if mode not in ("merge", "overwrite"):
        raise HTTPException(422, "mode must be merge or overwrite")
    content = await file.read(5 * 1024 * 1024 + 1)
    if len(content) > 5 * 1024 * 1024:
        raise HTTPException(413, "The file is larger than 5 MB.")
    return import_vendors(db, read_vendors(content, file.filename or ""), overwrite=mode == "overwrite")


@router.post("/vendors", status_code=201)
def create_vendor(body: VendorIn, db=Depends(get_db)):
    return svc.create_vendor(db, body)


@router.put("/vendors/{vid}")
def update_vendor(vid: str, body: VendorIn, db=Depends(get_db)):
    return svc.update_vendor(db, vid, body)


@router.delete("/vendors/{vid}", status_code=204)
def delete_vendor(vid: str, db=Depends(get_db)):
    svc.delete_vendor(db, vid)


# ---- purchase orders --------------------------------------------------------------------------

PO = "/purchase-orders"


@router.get(f"{PO}/next-no")
def next_no(on: date | None = Query(None, alias="date"), db=Depends(get_db)):
    return {"po_no": svc.suggest_po_no(db, on)}


@router.get(f"{PO}/quote-options")
def quote_options(db=Depends(get_db)):
    """Recent quotations a PO can be linked to (ref no and customer only), for members without Quotations."""
    rows = db.table("quotes").select("id, ref_no, quote_date, customers(company_name)").order(
        "created_at", desc=True).limit(300).execute().data
    return [{"id": r["id"], "ref_no": r["ref_no"], "customer": (r.get("customers") or {}).get("company_name", "")}
            for r in rows]


@router.get(f"{PO}/customer-po-options")
def customer_po_options(db=Depends(get_db)):
    """Customer POs a purchase can be counted against, for members without the Customer POs module."""
    return customer_po_choices(db)


@router.post(f"{PO}/import/read")
async def import_read(files: list[UploadFile] = File(...), db=Depends(get_db)):
    """Old POs (PDF / Excel / Word, up to 20 at a time) read into drafts to check before saving."""
    if len(files) > 20:
        raise HTTPException(400, "Upload up to 20 files at a time.")
    loaded, too_big = [], []
    for f in files:
        content = await f.read(10 * 1024 * 1024 + 1)
        (too_big if len(content) > 10 * 1024 * 1024 else loaded).append((f.filename or "file", content))
    return po_import.read_files(db, loaded) + [
        {"filename": n, "draft": None, "error": "The file is larger than 10 MB.", "already_imported": False,
         "vendor_id": None} for n, _ in too_big]


@router.post(f"{PO}/import/save", status_code=201)
def import_save(body: PoImportIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    """One checked draft saved as a sent PO; attach the original file afterwards via /files."""
    return po_import.save(db, body, user)


@router.get(f"{PO}/summary")
def purchase_summary(db=Depends(get_db)):
    """What we bought per customer, project and customer PO."""
    return svc.purchase_summary(db)


@router.post(f"{PO}/preview")
def preview(body: PurchaseOrderIn, request: Request, format: str = "pdf", db=Depends(get_db)):
    """The PO as it will print, from the unsaved form (marked DRAFT)."""
    po = svc.preview_po(db, body)
    if format == "html":
        scheme = request.headers.get("x-forwarded-proto", request.url.scheme).split(",")[0].strip()
        host = request.headers.get("x-forwarded-host", request.url.netloc)
        return HTMLResponse(render_po_html(po, po_company(db), f"{scheme}://{host}/static"))
    return Response(po_pdf(po, po_company(db)), media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="{po_file_name(po)}"'})


@router.get(PO)
def list_pos(search: str = "", status: str = "", quote_id: str = "", customer_id: str = "",
             customer_po_id: str = "", project: str = "", customer_po_no: str = "", db=Depends(get_db)):
    return svc.list_pos(db, search, status, quote_id, customer_id, customer_po_id, project, customer_po_no)


@router.post(PO, status_code=201)
def create_po(body: PurchaseOrderIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.create_po(db, body, user.id)


@router.get(f"{PO}/{{pid}}")
def get_po(pid: str, db=Depends(get_db)):
    return svc.fetch_po(db, pid)


@router.put(f"{PO}/{{pid}}")
def update_po(pid: str, body: PurchaseOrderIn, db=Depends(get_db)):
    return svc.update_po(db, pid, body)


@router.delete(f"{PO}/{{pid}}", status_code=204)
def delete_po(pid: str, db=Depends(get_db)):
    svc.delete_po(db, pid)


@router.post(f"{PO}/{{pid}}/duplicate", status_code=201)
def duplicate_po(pid: str, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.duplicate_po(db, pid, user.id)


@router.post(f"{PO}/{{pid}}/approve")
def approve(pid: str, db=Depends(get_db), admin: CurrentUser = Depends(require_admin)):
    return svc.approve(db, pid, admin)


@router.post(f"{PO}/{{pid}}/cancel")
def cancel(pid: str, db=Depends(get_db), admin: CurrentUser = Depends(require_admin)):
    return svc.cancel(db, pid)


@router.post(f"{PO}/{{pid}}/mark-sent")
def mark_sent(pid: str, db=Depends(get_db)):
    return svc.mark_sent(db, pid)


@router.post(f"{PO}/{{pid}}/receipts")
def add_receipt(pid: str, body: ReceiptIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.add_receipt(db, pid, body, user.id)


@router.delete(f"{PO}/{{pid}}/receipts/{{rid}}")
def delete_receipt(pid: str, rid: str, db=Depends(get_db)):
    return svc.delete_receipt(db, pid, rid)


@router.delete(f"{PO}/{{pid}}/receipt-entries/{{gid}}")
def delete_grn(pid: str, gid: str, db=Depends(get_db)):
    return svc.delete_grn(db, pid, gid)


@router.post(f"{PO}/{{pid}}/receipt-entries/{{gid}}/files", status_code=201)
async def upload_grn_files(pid: str, gid: str, files: list[UploadFile] = File(...), db=Depends(get_db),
                           user: CurrentUser = Depends(get_current_user)):
    """The vendor's DC (scan, photo, PDF) for one goods-received entry."""
    for f in files:
        svc.add_file(db, pid, f.filename or "file", await f.read(MAX_FILE_BYTES + 1), f.content_type, user.id, grn_id=gid)
    return svc.fetch_po(db, pid)


@router.post(f"{PO}/{{pid}}/payments")
def add_payment(pid: str, body: PaymentIn, db=Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return svc.add_payment(db, pid, body, user.id)


@router.delete(f"{PO}/{{pid}}/payments/{{payment_id}}")
def delete_payment(pid: str, payment_id: str, db=Depends(get_db)):
    return svc.delete_payment(db, pid, payment_id)


# ---- document and email -----------------------------------------------------------------------

@router.get(f"{PO}/{{pid}}/html", response_class=HTMLResponse)
def preview_html(pid: str, request: Request, db=Depends(get_db)):
    scheme = request.headers.get("x-forwarded-proto", request.url.scheme).split(",")[0].strip()
    host = request.headers.get("x-forwarded-host", request.url.netloc)
    return render_po_html(svc.fetch_po(db, pid), po_company(db), f"{scheme}://{host}/static")


@router.get(f"{PO}/{{pid}}/pdf")
def download_pdf(pid: str, db=Depends(get_db)):
    po = svc.fetch_po(db, pid)
    return Response(po_pdf(po, po_company(db)), media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="{po_file_name(po)}"'})


@router.get(f"{PO}/{{pid}}/email-draft")
def email_draft(pid: str, db=Depends(get_db)):
    po = svc.fetch_po(db, pid)
    v = po.get("vendors") or {}
    company = po_company(db)
    return {
        "to": [v["email"]] if v.get("email") else [],
        "cc": [],
        "subject": f"Purchase Order {po['po_no']} - Emechanicz Test Solutions",
        "body": (f"Dear {v.get('contact_person') or 'Sir/Madam'},\n\n"
                 f"Please find attached our purchase order {po['po_no']}. Kindly acknowledge it and confirm "
                 "the delivery date.\n\nPlease mention the PO number on your invoice and delivery challan.\n\n"
                 f"Thanks & Regards,\n{company.get('name', '')}\n"
                 f"M {company.get('phone', '')}\n{company.get('emails', '')}"),
    }


@router.post(f"{PO}/{{pid}}/send-email")
def send_email(pid: str, body: SendEmailIn, db=Depends(get_db)):
    po = svc.fetch_po(db, pid)
    if po["status"] not in ("approved", "sent"):
        raise HTTPException(409, "Only an approved PO can be emailed to the vendor.")
    try:
        send_mail(body.to, body.cc, body.subject, body.body,
                  [(po_file_name(po), po_pdf(po, po_company(db)), "application/pdf")])
    except MailNotConfigured as e:
        raise HTTPException(503, str(e))
    except MailError as e:
        raise HTTPException(502, str(e))
    svc.mark_sent(db, pid)
    return {"sent": True}


# ---- attached files: the vendor's quotation and anything else --------------------------------

@router.post(f"{PO}/{{pid}}/files", status_code=201)
async def upload_files(pid: str, files: list[UploadFile] = File(...), db=Depends(get_db),
                       user: CurrentUser = Depends(get_current_user)):
    for f in files:
        svc.add_file(db, pid, f.filename or "file", await f.read(MAX_FILE_BYTES + 1), f.content_type, user.id)
    return svc.fetch_po(db, pid)


@router.get(f"{PO}/{{pid}}/files/{{fid}}")
def download_file(pid: str, fid: str, inline: bool = False, db=Depends(get_db)):
    meta, content = svc.read_file(db, pid, fid)
    how = "inline" if inline else "attachment"
    return Response(content, media_type=meta["content_type"],
                    headers={"Content-Disposition": f'{how}; filename="{meta["name"]}"'})


@router.delete(f"{PO}/{{pid}}/files/{{fid}}", status_code=204)
def delete_file(pid: str, fid: str, db=Depends(get_db)):
    svc.delete_file(db, pid, fid)
