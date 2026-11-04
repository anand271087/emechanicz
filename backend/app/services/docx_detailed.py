"""Word (.docx) export of the Detailed (proposal) quotation format."""
import io

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Mm, Pt, RGBColor

from app.services.docx_gen import CENTER, LEFT, RIGHT, _borders, _page_header, _para, _set_widths, _write, bom_annexure
from app.services.formatting import format_date, money, qty
from app.services.pdf import fill_placeholders, part_columns
from app.services.quote_layout import table_rows

BLUE = RGBColor(0x2F, 0x54, 0x96)
NAVY = RGBColor(0x1F, 0x38, 0x64)
TEXT_WIDTH = Pt(483)  # A4 width minus 56pt side margins
COLS = [Pt(44), Pt(236), Pt(48), Pt(77), Pt(78)]


def _field(paragraph, instruction: str) -> None:
    field = OxmlElement("w:fldSimple")
    field.set(qn("w:instr"), instruction)
    run = OxmlElement("w:r")
    text = OxmlElement("w:t")
    text.text = "1"
    run.append(text)
    field.append(run)
    paragraph._p.append(field)


def _page_numbers(section) -> None:
    """Footer reading "Page X of Y", filled in by Word."""
    p = section.footer.paragraphs[0]
    p.alignment = RIGHT
    p.add_run("Page ").font.size = Pt(9)
    _field(p, "PAGE")
    p.add_run(" of ").font.size = Pt(9)
    _field(p, "NUMPAGES")


def _heading(doc, number: int, text: str, page_break: bool = False) -> None:
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(18)
    p.paragraph_format.space_after = Pt(8)
    p.paragraph_format.page_break_before = page_break
    run = p.add_run(f"{number}. {text}")
    run.bold, run.font.size, run.font.color.rgb = True, Pt(12), NAVY


def _text(doc, text: str, bold=False, size=10.5, color=None, align=LEFT, indent=None, space_after=6):
    p = doc.add_paragraph()
    p.alignment = align
    p.paragraph_format.space_after = Pt(space_after)
    if indent is not None:
        p.paragraph_format.left_indent = indent
    for i, line in enumerate((text or "").split("\n")):
        run = p.add_run(line)
        run.bold, run.font.size = bold, Pt(size)
        if color:
            run.font.color.rgb = color
        if i < len(text.split("\n")) - 1:
            run.add_break()
    return p


def _cover(doc, quote: dict, d: dict, company: dict) -> None:
    top = doc.add_table(rows=1, cols=2)
    _set_widths(top, [Pt(283), Pt(200)])
    title = top.cell(0, 0).paragraphs[0].add_run("Quotation")
    title.bold, title.font.size, title.font.color.rgb = True, Pt(22), BLUE
    addr = top.cell(0, 1).paragraphs[0]
    for i, line in enumerate((company.get("detailed_cover_address") or "").split("\n")):
        run = addr.add_run(line)
        run.font.size, run.font.color.rgb = Pt(9.5), BLUE
        run.add_break() if i < len((company.get("detailed_cover_address") or "").split("\n")) - 1 else None

    _text(doc, "", space_after=30)
    _text(doc, "Prepared for", size=13, color=BLUE, space_after=20)
    _text(doc, d.get("project_title", ""), bold=True, size=15, color=BLUE, space_after=40)
    customer = (quote.get("customers") or {}).get("company_name", "")
    to = customer + "," + (f"\nKind Attn: {quote['kind_attn']}" if quote.get("kind_attn") else "")
    _text(doc, to, bold=True, size=14, color=BLUE, space_after=30)
    _text(doc, f"ETS Ref No: {quote['ref_no']}\nIssue Status: {quote.get('issue_status', '')}\n"
               f"Date: {format_date(quote['quote_date'])}", bold=True, space_after=10)


def _price_table(doc, quote: dict) -> None:
    cur = quote.get("currency") or "INR"
    sym, word = ("$", "USD") if cur == "USD" else ("", "Rupees")
    rows = table_rows(quote.get("quote_items", []))
    parts_cols = part_columns(quote.get("quote_items", []))
    k = len(parts_cols)
    extra = 1 if len(rows) > 1 else 0
    t = doc.add_table(rows=len(rows) + 1 + extra, cols=5 + k)
    t.style = "Table Grid"
    _borders(t)
    _set_widths(t, [COLS[0], Pt(236 - 54 * k), *[Pt(54)] * k, *COLS[2:]])
    headings = ["Sl No", "Description", *[label for _, label in parts_cols], "Qty", f"Unit Price {word}", f"Total Price {word}"]
    for i, h in enumerate(headings):
        _write(t.cell(0, i), h, CENTER, bold=True)
    for n, r in enumerate(rows, start=1):
        _write(t.cell(n, 0), str(r["sl_no"]), CENTER)
        _write(t.cell(n, 1), r["description"], CENTER)
        for j, (key, _) in enumerate(parts_cols):
            _write(t.cell(n, 2 + j), r.get(key) or "", CENTER)
        if r["span"] == 0:
            continue
        values = (qty(r["qty"]),
                  f"{sym}{money(r['unit_price'], cur)}" if r["unit_price"] is not None else "",
                  f"{sym}{money(r['total'], cur)}" if r["total"] is not None else "")
        for col, text in zip((2 + k, 3 + k, 4 + k), values):
            cell = t.cell(n, col)
            if r["span"] > 1:
                cell = cell.merge(t.cell(n + r["span"] - 1, col))
            _write(cell, text, CENTER)
    if extra:
        last = len(rows) + 1
        _write(t.cell(last, 1), "Total", CENTER, bold=True)
        _write(t.cell(last, 4 + k), f"{sym}{money(quote.get('subtotal'), cur)}", CENTER, bold=True)


def _numbered(doc, items: list[str], start: int) -> None:
    for i, item in enumerate((x for x in items if x.strip()), start=start):
        p = _text(doc, f"{i}.\t{item}", space_after=3)
        p.paragraph_format.left_indent = Pt(28)
        p.paragraph_format.first_line_indent = Pt(-28)


def detailed_docx(quote: dict, company: dict) -> bytes:
    d = fill_placeholders(quote.get("details") or {}, quote)
    terms = fill_placeholders(quote.get("terms") or [], quote)
    customer = (quote.get("customers") or {}).get("company_name", "")

    doc = Document()
    section = doc.sections[0]
    section.page_width, section.page_height = Mm(210), Mm(297)
    section.left_margin = section.right_margin = Pt(56)
    section.top_margin, section.bottom_margin = Pt(82), Pt(60)
    section.header_distance, section.footer_distance = Pt(24), Pt(18)
    normal = doc.styles["Normal"]
    normal.font.name, normal.font.size = "Calibri", Pt(10.5)
    normal.paragraph_format.space_after = Pt(0)
    _page_header(section)
    _page_numbers(section)

    _cover(doc, quote, d, company)

    _heading(doc, 1, "Introduction")
    for para in (d.get("introduction") or "").split("\n\n"):
        if para.strip():
            _text(doc, para.strip(), align=WD_ALIGN_PARAGRAPH.JUSTIFY)

    _heading(doc, 2, "Overview of the proposal", page_break=True)
    _text(doc, d.get("overview", ""))

    _heading(doc, 3, "Price Details for Scope of Work:")
    _price_table(doc, quote)

    number = 4
    if [x for x in d.get("deliverables", []) if x.strip()]:
        _heading(doc, number, f"List of Deliverables as per the specification of {customer}:")
        for x in d["deliverables"]:
            if x.strip():
                doc.add_paragraph(x, style="List Bullet").paragraph_format.left_indent = Pt(50)
        number += 1

    _heading(doc, number, "Payment terms and conditions")
    _numbered(doc, terms, 1)
    if d.get("order_address"):
        _text(doc, d["order_address"], bold=True, indent=Pt(70))
    for label, who in (("Sales", d.get("sales_contact") or {}), ("Technical", d.get("technical_contact") or {})):
        if who.get("name"):
            lines = [f"Point of Contact for {label}: {who['name']}"]
            lines += [f"Mobile: {who['mobile']}"] if who.get("mobile") else []
            lines += [f"Email: {who['email']}"] if who.get("email") else []
            _text(doc, "\n".join(lines), bold=True, indent=Pt(70), space_after=10)
    bank = [b for b in d.get("bank_details", []) if b.strip()]
    if bank:
        _text(doc, "Our Bank Details:", bold=True, color=NAVY, space_after=3)
        for letter, line in zip("abcdefghijklmnop", bank):
            _text(doc, f"{letter}. {line}", indent=Pt(60), space_after=1)
        _text(doc, "", space_after=4)
    _numbered(doc, d.get("terms_after", []), len(terms) + 1)

    if d.get("closing"):
        _text(doc, d["closing"], space_after=10)
    _text(doc, "Signed for and on behalf of", space_after=10)
    _text(doc, f"For {company.get('signatory_name') or company.get('name', '')}.", space_after=10)
    _text(doc, "Authorized Signatory", space_after=30)
    if company.get("system_generated_note"):
        _text(doc, company["system_generated_note"])
    bom_annexure(doc, quote)

    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()
