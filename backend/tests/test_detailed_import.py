"""Reading Detailed (proposal) quotations back in."""
import pytest

from app.services.docx_gen import quote_docx
from app.services.quote_reader import _parse, read_quote
from scripts.render_sample import DETAILED_COMPANY, detailed_sample_quote, sample_quote, COMPANY
from tests.fakes import make_client


def check_detailed(d):
    s = detailed_sample_quote()
    det = s["details"]
    assert d["format"] == "detailed" and d["currency"] == "USD"
    assert d["customer_name"] == "Acme Solar Pvt Ltd" and d["kind_attn"] == "Mr. A Kumar"
    assert (d["ref_no"], d["issue_status"], d["quote_date"]) == ("ETS/QUO/AC1/24-25", "01", "2024-05-14")
    x = d["details"]
    assert x["project_title"].replace("\n", " ") == det["project_title"]
    assert "enquiry from Acme Solar Pvt Ltd" in x["introduction"]
    assert x["deliverables"] == det["deliverables"]
    assert [t.split(":")[0] for t in d["terms"]] == [
        "All prices are quoted in USD unless otherwise stated.", "Delivery", "GST @ 18% Tax will be extra as per the government rules",
        "Payment Terms", "Carriage", "Mode of Payment"]
    assert x["order_address"].startswith("Emechanicz Test Solutions Pvt Ltd")
    assert x["sales_contact"] == det["sales_contact"] and x["technical_contact"] == det["technical_contact"]
    assert len(x["bank_details"]) == 6 and x["bank_details"][0] == "Name of the Bank: State Bank of India"
    assert [t.split(":")[0] for t in x["terms_after"]] == ["Purchase Order", "Validity of quotation",
                                                           "Acceptance Criteria", "Force Majeure"]
    assert x["closing"].startswith("If you require any further information")
    assert [(i["qty"], i["unit_price"]) for i in d["items"]] == [(2, 9045)]
    assert d["warnings"] == []


@pytest.mark.pdf
def test_detailed_pdf_round_trip():
    from app.services.pdf import quote_pdf
    check_detailed(read_quote("q.pdf", quote_pdf(detailed_sample_quote(), DETAILED_COMPANY)))


def test_detailed_docx_round_trip():
    check_detailed(read_quote("q.docx", quote_docx(detailed_sample_quote(), DETAILED_COMPANY)))


OLD_WORD_LINES = [
    "'Quotation'", "Prepared for", "FX-300 Board Cassette (620-0001r03)",
    "Emechanicz Test Solutions Pvt Ltd No.190/3, Kalkere Village", "5th cross , Bangalore", "M: +91 99805 92929",
    "Acme Solar Pvt Ltd.,", "Kind Attn: Mr. B Kumar", "ETS Ref No: ETS/QUO/AC21/25-26", "Issue Status: 01",
    "Date: 21-06-2024", "1. Introduction", "This document has been prepared in response to the enquiry from Acme Solar Pvt Ltd.",
    "Emechanicz is pleased to respond.", "2. Overview of the proposal", "The Cassette with Twist lock.",
    "3. Price Details for Scope of Work:",
    "Sl No | Description | Qty | Unit Price Rupees | Total Price Rupees", "1 | Price for Total Scope | 3 | 3,50,648 | 10,51,944",
    "4. List of Deliverables as per the specification of Acme :", "• FX-300 Board Cassette", "• 4 Ports USB HUB-1",
    "4. Payment terms and conditions", "1. All prices are quoted in rupees unless otherwise stated,",
    "2. Payment Terms: Net 30 Days", "3. Mode of Payment: Through ECS Transfer/Cheque Order to be placed on:",
    "Emechanicz Test Solutions Pvt Ltd", "No.190/3, Kalkere Village, Bengaluru-560016.",
    "Point of Contact for Sales: Mrs. Ramya", "Mobile: 99805 92929", "Email: sales@emechanicz.com",
    "Our Bank Details:", "a. Name of the Bank: State Bank of India", "b. Bank Account number: 000000000000",
    "(As appearing on the cheque book/pass book)", "4. Validity of quotation: 26 Days from the date of proposal.",
    "If you require any further information / clarification, please feel free to contact us.",
    "Signed for and on behalf of", "For Emechanicz Test Solution Pvt ltd.", "Page 3 of 3"]
OLD_WORD_TABLE = [["Sl No", "Description", "Qty", "Unit Price Rupees", "Total Price Rupees"],
                  ["1", "Price for Total Scope of work standard Cassette", "3", "3,50,648", "10,51,944"],
                  ["", "drilling, assembly and wiring", "", "", ""]]


def test_old_word_detailed_in_rupees():
    d = _parse(OLD_WORD_LINES, [OLD_WORD_TABLE], continuations=True, source="doc")
    x = d["details"]
    assert (d["format"], d["currency"]) == ("detailed", "INR")
    assert d["customer_name"] == "Acme Solar Pvt Ltd." and d["kind_attn"] == "Mr. B Kumar"
    assert x["project_title"] == "FX-300 Board Cassette (620-0001r03)"
    assert x["introduction"].split("\n\n")[1] == "Emechanicz is pleased to respond."
    assert x["deliverables"] == ["FX-300 Board Cassette", "4 Ports USB HUB-1"]
    assert d["terms"][-1] == "Mode of Payment: Through ECS Transfer/Cheque Order to be placed on:"
    assert x["order_address"] == "Emechanicz Test Solutions Pvt Ltd\nNo.190/3, Kalkere Village, Bengaluru-560016."
    assert x["technical_contact"] == {"name": "", "mobile": "", "email": ""}
    assert x["bank_details"] == ["Name of the Bank: State Bank of India",
                                 "Bank Account number: 000000000000 (As appearing on the cheque book/pass book)"]
    assert x["terms_after"] == ["Validity of quotation: 26 Days from the date of proposal."]
    assert [(i["description"], i["qty"], i["unit_price"]) for i in d["items"]] == [
        ("Price for Total Scope of work standard Cassette drilling, assembly and wiring", 3, 350648)]


def test_standard_files_stay_standard():
    d = read_quote("q.docx", quote_docx(sample_quote(), COMPANY))
    assert (d["format"], d["currency"]) == ("standard", "INR") and d["details"] == {}


def test_import_save_keeps_format_currency_and_details():
    c, db = make_client(role="admin")
    s = detailed_sample_quote()
    r = c.post("/api/v1/quotes/import/save", json={
        "customer_name": "Acme Solar Pvt Ltd", "kind_attn": "Mr. A Kumar", "ref_no": "ETS/QUO/AC1/24-25",
        "quote_date": "2024-05-14", "issue_status": "01", "terms": s["terms"], "format": "detailed", "currency": "USD",
        "details": s["details"], "items": [{"sl_no": 1, "description": "Fixture", "qty": 2, "unit_price": 9045}]})
    assert r.status_code == 201, r.text
    q = r.json()
    assert (q["format"], q["currency"], q["subtotal"]) == ("detailed", "USD", 18090)
    assert q["details"]["deliverables"] == s["details"]["deliverables"]


def test_pdf_with_broken_ti_tt_letters_still_reads_structure():
    """Some PDF exports (e.g. Pages) write "ti"/"tt" as stray characters: "condi'ons", "Kind AGn"."""
    garbled = [l.replace("Attn", "AGn").replace("Introduction", "Introduc<on")
                .replace("Payment terms and conditions", "Payment terms and condi'ons").replace("Validity of quotation", "Validity of quota<on")
               for l in OLD_WORD_LINES]
    d = _parse(garbled, [OLD_WORD_TABLE], continuations=True, source=".pdf")
    assert d["kind_attn"] == "Mr. B Kumar" and d["customer_name"] == "Acme Solar Pvt Ltd."
    assert d["details"]["deliverables"] == ["FX-300 Board Cassette", "4 Ports USB HUB-1"]
    assert len(d["terms"]) == 3 and d["details"]["sales_contact"]["name"] == "Mrs. Ramya"
    assert any("garbled" in w for w in d["warnings"])
