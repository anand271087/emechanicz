"""Purchase order document (HTML preview and PDF), on the same letterhead as the quotation."""
import re

from app.services.pdf import STATIC_DIR, _env

WATERMARKS = {"draft": "DRAFT", "cancelled": "CANCELLED"}


def render_po_html(po: dict, company: dict, static_url: str | None = None) -> str:
    return _env.get_template("purchase_order.html").render(
        po=po, c=company, v=po.get("vendors") or {}, quote_ref=(po.get("quotes") or {}).get("ref_no", ""),
        show_hsn=any((it.get("hsn") or "").strip() for it in po.get("items", [])),
        watermark=WATERMARKS.get(po["status"], ""), static=static_url or STATIC_DIR.as_uri())


def po_pdf(po: dict, company: dict) -> bytes:
    from weasyprint import HTML

    return HTML(string=render_po_html(po, company)).write_pdf()


def po_file_name(po: dict) -> str:
    vendor = (po.get("vendors") or {}).get("name", "")
    raw = f"PO-{po['po_no'].replace('/', '-')}-{vendor}".strip("-")
    return re.sub(r"[^A-Za-z0-9 ._-]", "", raw).strip().rstrip(".") + ".pdf"
