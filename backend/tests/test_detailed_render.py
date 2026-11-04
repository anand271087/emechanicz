"""Rendering the Detailed (proposal) format and currency-aware Standard documents."""
import io
import re

import pytest
from docx import Document

from app.services.docx_gen import quote_docx
from app.services.pdf import render_quote_html
from tests.sample_data import COMPANY, QUOTE

DETAILS = {
    "project_title": "FX-100 Universal FT Fixture",
    "introduction": "This document has been prepared in response to the enquiry from {customer} for {project}.",
    "overview": "The Tester BON with Aluminum Casing Box.\nAdditional Probe if any, will be extra at actual.",
    "deliverables": ["FX-100 Universal FT Fixture", "Wooden Pallet with Fermentation Certificate"],
    "order_address": "Emechanicz Test Solutions Pvt Ltd\nNo.190/3, Kalkere Village, Bengaluru-560016.",
    "sales_contact": {"name": "Mrs. Ramya", "mobile": "99805 92929", "email": "sales@emechanicz.com"},
    "technical_contact": {"name": "Mr. B Tech", "mobile": "90000 00000", "email": "tech@emechanicz.com"},
    "bank_details": ["Name of the Bank: State Bank of India", "IFSC CODE: SBIN0000000"],
    "terms_after": ["Purchase Order: Purchase order should be to the address shown above",
                    "Acceptance Criteria: tests completed after delivery to {customer}."],
    "closing": "If you require any further information / clarification, please feel free to contact us.",
}
ITEM = {"sl_no": 1, "description": "Price for Total Scope of work standard test fixture", "qty": 2,
        "unit_price": 9045.0, "total": 18090.0, "group_id": None}
DETAILED = {**QUOTE, "format": "detailed", "currency": "USD", "details": DETAILS, "subtotal": 18090.0,
            "amount_in_words": "Eighteen Thousand Ninety Only", "quote_items": [ITEM],
            "customers": {"company_name": "Acme Solar Pvt Ltd"}, "kind_attn": "Mr. A Kumar",
            "ref_no": "ETS/QUO/AC1/24-25", "issue_status": "01", "quote_date": "2024-05-14",
            "terms": ["All prices are quoted in {currency} unless otherwise stated.", "Payment Terms: Net 30 Days",
                      "Mode of Payment: Through ECS Transfer/Cheque. Order to be placed on:"]}
COMPANY_D = {**COMPANY, "detailed_cover_address": "Emechanicz Test Solutions Pvt Ltd\nNo.190/3, Kalkere Village"}


def html(q=DETAILED):
    return render_quote_html(q, COMPANY_D)


def text_of(h: str) -> str:
    h = re.sub(r"<style.*?</style>", " ", h, flags=re.S)
    return " ".join(re.sub(r"<[^>]+>", " ", h).split())


# --- Standard format with a currency ---

def test_standard_usd_uses_western_grouping_and_usd_label():
    q = {**QUOTE, "currency": "USD", "subtotal": 2178000.0,
         "amount_in_words": "Two Million One Hundred Seventy Eight Thousand Only"}
    t = text_of(render_quote_html(q, COMPANY))
    assert "2,178,000.00" in t and "21,78,000.00" not in t
    assert "USD Two Million One Hundred Seventy Eight Thousand Only" in t


def test_standard_defaults_to_inr():
    t = text_of(render_quote_html(QUOTE, COMPANY))
    assert "21,78,000.00" in t and "INR" in t


# --- Detailed format ---

def test_detailed_cover_fields():
    t = text_of(html())
    for s in ["Prepared for", "FX-100 Universal FT Fixture", "Acme Solar Pvt Ltd",
              "Kind Attn: Mr. A Kumar", "ETS Ref No: ETS/QUO/AC1/24-25", "Issue Status: 01",
              "Date: 14-05-2024", "No.190/3, Kalkere Village"]:
        assert s in t, s


def test_detailed_sections_numbered_one_to_five():
    t = text_of(html())
    heads = re.findall(r"\b([1-5])\. (Introduction|Overview of the proposal|Price Details for Scope of Work|"
                       r"List of Deliverables|Payment terms and conditions)", t)
    assert [h[0] for h in heads] == ["1", "2", "3", "4", "5"]


def test_detailed_placeholders_filled():
    t = text_of(html())
    assert "{" not in t
    assert "enquiry from Acme Solar Pvt Ltd for FX-100 Universal FT Fixture." in t
    assert "All prices are quoted in USD unless otherwise stated." in t
    assert "tests completed after delivery to Acme Solar Pvt Ltd." in t


def test_detailed_price_table_in_usd_without_total_row_for_one_item():
    h = html()
    t = text_of(h)
    assert "Unit Price USD" in t and "Total Price USD" in t
    assert "$9,045.00" in t and "$18,090.00" in t
    assert 'class="grand"' not in h


def test_detailed_total_row_with_several_items_and_rupees():
    q = {**DETAILED, "currency": "INR", "subtotal": 1051944.0,
         "quote_items": [{**ITEM, "unit_price": 350648.0, "total": 701296.0},
                         {**ITEM, "sl_no": 2, "qty": 1, "unit_price": 350648.0, "total": 350648.0}]}
    h = html(q)
    t = text_of(h)
    assert "Unit Price Rupees" in t and "3,50,648.00" in t and "$" not in t
    assert 'class="grand"' in h and "10,51,944.00" in t


def test_detailed_deliverables_contacts_bank_and_terms_numbering():
    t = text_of(html())
    assert "List of Deliverables as per the specification of Acme Solar Pvt Ltd" in t
    assert "Wooden Pallet with Fermentation Certificate" in t
    assert "Point of Contact for Sales: Mrs. Ramya" in t and "Point of Contact for Technical: Mr. B Tech" in t
    assert "Our Bank Details:" in t and "IFSC CODE: SBIN0000000" in t
    assert "3. Mode of Payment" in t and "4. Purchase Order" in t and "5. Acceptance Criteria" in t


def test_detailed_without_technical_contact_omits_it():
    q = {**DETAILED, "details": {**DETAILS, "technical_contact": {"name": "", "mobile": "", "email": ""}}}
    assert "Point of Contact for Technical" not in text_of(html(q))


def test_detailed_escapes_user_text():
    q = {**DETAILED, "details": {**DETAILS, "overview": "<script>x</script>"}}
    assert "<script>x" not in html(q)


@pytest.mark.pdf
def test_detailed_pdf_pages_have_logo_and_page_numbers():
    from pypdf import PdfReader
    from app.services.pdf import quote_pdf
    pages = PdfReader(io.BytesIO(quote_pdf(DETAILED, COMPANY_D))).pages
    assert len(pages) >= 2
    for n, page in enumerate(pages, start=1):
        assert f"Page {n} of {len(pages)}" in page.extract_text()
        assert len(re.findall(rb"/\S+ Do\b", page.get_contents().get_data())) == 1


def test_detailed_docx_contents():
    doc = Document(io.BytesIO(quote_docx(DETAILED, COMPANY_D)))
    body = "\n".join(p.text for p in doc.paragraphs)
    cells = "\n".join(c.text for t in doc.tables for r in t.rows for c in r.cells)
    for s in ["Prepared for", "FX-100 Universal FT Fixture", "1. Introduction", "5. Payment terms and conditions",
              "Point of Contact for Technical: Mr. B Tech", "IFSC CODE: SBIN0000000"]:
        assert s in body, s
    assert "Unit Price USD" in cells and "$18,090.00" in cells
    assert "{" not in body + cells
    footer_xml = doc.sections[0].footer._element.xml
    assert "PAGE" in footer_xml and "NUMPAGES" in footer_xml


def test_preview_and_downloads_use_cover_address_from_settings():
    from tests.fakes import make_client
    c, db = make_client()
    db.tables["app_settings"].append({"key": "detailed_defaults", "value": {"cover_address": "Emechanicz HQ\nBengaluru"}})
    cid = c.post("/api/v1/customers", json={"company_name": "Acme"}).json()["id"]
    qid = c.post("/api/v1/quotes", json={"ref_no": "R-1", "customer_id": cid, "quote_date": "2026-11-04",
                                         "format": "detailed", "details": {"project_title": "FX-100"}}).json()["id"]
    assert "Emechanicz HQ" in c.get(f"/api/v1/quotes/{qid}/html").text
    doc = Document(io.BytesIO(c.get(f"/api/v1/quotes/{qid}/docx").content))
    assert "Emechanicz HQ" in "\n".join(cell.text for t in doc.tables for r in t.rows for cell in r.cells)
