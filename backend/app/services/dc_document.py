"""Delivery challan document (HTML preview and PDF), in the company's ETS-DC delivery note layout."""
import re

from app.services.app_settings import document_company, get_setting
from app.services.pdf import STATIC_DIR, _env


def dc_company(db) -> dict:
    return {**document_company(db), "dc_defaults": get_setting(db, "dc_defaults")}


def render_dc_html(dc: dict, company: dict, static_url: str | None = None) -> str:
    inward = dc["direction"] == "inward"
    return _env.get_template("delivery_challan.html").render(
        dc=dc, c=company, d=company.get("dc_defaults") or {}, inward=inward,
        title="Inward Delivery Note" if inward else "Delivery Note",
        show_remarks=any((it.get("remarks") or "").strip() for it in dc.get("items", [])),
        blank_rows=max(0, 6 - len(dc.get("items", []))), static=static_url or STATIC_DIR.as_uri())


def dc_pdf(dc: dict, company: dict) -> bytes:
    from app.services.pdf import html_to_pdf

    return html_to_pdf(render_dc_html(dc, company))


def dc_file_name(dc: dict) -> str:
    raw = f"{dc['dc_no'].replace('/', '-')}-{dc.get('party_name', '')}"
    return re.sub(r"[^A-Za-z0-9 ._-]", "", raw).strip().rstrip(".") + ".pdf"
