"""Purchase order document (HTML preview and PDF) in the company's boxed PO layout."""
import re

from app.services.app_settings import document_company, get_setting
from app.services.pdf import STATIC_DIR, _env
from app.services.formatting import format_date

WATERMARKS = {"draft": "DRAFT", "cancelled": "CANCELLED"}


def po_company(db) -> dict:
    """Company details plus the PO defaults (billing address, TIN line) the document prints."""
    return {**document_company(db), "po_defaults": get_setting(db, "po_defaults")}


def note_lines(po: dict) -> list[str]:
    """The Note row under the items: the PO's own note, line by line."""
    return [l for l in (po.get("notes") or "").split("\n") if l.strip()]


def deliver_to(po: dict, defaults: dict) -> str:
    """Where the goods go: the PO's address, else our default delivery address, else our billing address."""
    for text in (po.get("delivery_address"), defaults.get("delivery_address"), defaults.get("billing_address")):
        if (text or "").strip():
            return text.strip()
    return ""


def order_details(po: dict) -> list[tuple[str, str]]:
    """Label/value lines printed beside the delivery address."""
    rows = [("Location", po.get("location") or "")]
    if po.get("delivery_date"):
        rows.append(("Delivery Date", format_date(po["delivery_date"])))
    if (po.get("reference") or "").strip():
        rows.append(("Vendor Quote Ref", po["reference"].strip()))
    return [(k, v) for k, v in rows if v]


def render_po_html(po: dict, company: dict, static_url: str | None = None) -> str:
    v = po.get("vendors") or {}
    gstin = (v.get("gstin") or "").strip()
    d = company.get("po_defaults") or {}
    return _env.get_template("purchase_order.html").render(
        po=po, c=company, d=d, v=v, deliver_to=deliver_to(po, d), details=order_details(po),
        state_code=gstin[:2] if gstin[:2].isdigit() else "",
        show_hsn=any((it.get("hsn") or "").strip() for it in po.get("items", [])),
        note_lines=note_lines(po), watermark=WATERMARKS.get(po["status"], ""),
        static=static_url or STATIC_DIR.as_uri())


def po_pdf(po: dict, company: dict) -> bytes:
    from app.services.pdf import html_to_pdf

    return html_to_pdf(render_po_html(po, company))


def po_file_name(po: dict) -> str:
    vendor = (po.get("vendors") or {}).get("name", "")
    raw = f"PO-{po['po_no'].replace('/', '-')}-{vendor}".strip("-")
    return re.sub(r"[^A-Za-z0-9 ._-]", "", raw).strip().rstrip(".") + ".pdf"
