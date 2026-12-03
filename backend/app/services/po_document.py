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
    """What goes in the Note row: the PO's note, then delivery and reference details when given."""
    lines = [l for l in (po.get("notes") or "").split("\n") if l.strip()]
    if po.get("delivery_date"):
        lines.append(f"Delivery by: {format_date(po['delivery_date'])}")
    if (po.get("delivery_address") or "").strip():
        lines.append("Deliver to: " + ", ".join(l.strip().rstrip(",") for l in po["delivery_address"].split("\n")
                                               if l.strip()))
    if (po.get("reference") or "").strip():
        lines.append(f"Reference: {po['reference'].strip()}")
    return lines


def render_po_html(po: dict, company: dict, static_url: str | None = None) -> str:
    v = po.get("vendors") or {}
    gstin = (v.get("gstin") or "").strip()
    return _env.get_template("purchase_order.html").render(
        po=po, c=company, d=company.get("po_defaults") or {}, v=v,
        state_code=gstin[:2] if gstin[:2].isdigit() else "",
        show_hsn=any((it.get("hsn") or "").strip() for it in po.get("items", [])),
        note_lines=note_lines(po), watermark=WATERMARKS.get(po["status"], ""),
        static=static_url or STATIC_DIR.as_uri())


def po_pdf(po: dict, company: dict) -> bytes:
    from weasyprint import HTML

    return HTML(string=render_po_html(po, company)).write_pdf()


def po_file_name(po: dict) -> str:
    vendor = (po.get("vendors") or {}).get("name", "")
    raw = f"PO-{po['po_no'].replace('/', '-')}-{vendor}".strip("-")
    return re.sub(r"[^A-Za-z0-9 ._-]", "", raw).strip().rstrip(".") + ".pdf"
