import io

from docx import Document
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_TAB_ALIGNMENT
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Mm, Pt, RGBColor

from app.services.formatting import ORDINAL_RE, format_date, money, qty
from app.services.pdf import STATIC_DIR, fill_placeholders, part_columns
from app.services.quote_layout import table_rows

NAVY = RGBColor(0x17, 0x36, 0x5D)
HEADER_FILL = "A6C9EC"
TEXT_WIDTH = Pt(503)  # A4 width minus 46pt side margins
COL_WIDTHS = [Pt(38), Pt(291), Pt(27), Pt(76), Pt(71)]
LEFT, CENTER, RIGHT = WD_ALIGN_PARAGRAPH.LEFT, WD_ALIGN_PARAGRAPH.CENTER, WD_ALIGN_PARAGRAPH.RIGHT


def _shade(cell, fill: str) -> None:
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), fill)
    cell._tc.get_or_add_tcPr().append(shd)


def _write(cell, text: str, align=LEFT, bold=False) -> None:
    p = cell.paragraphs[0]
    p.alignment = align
    run = p.add_run(text)
    run.bold = bold
    cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER


def _para(doc, text="", size=None, bold=False, align=LEFT, color=None, indent=None, space_before=0):
    p = doc.add_paragraph()
    p.alignment = align
    p.paragraph_format.space_before = Pt(space_before)
    if indent is not None:
        p.paragraph_format.left_indent = indent
    if text:
        run = p.add_run(text)
        run.bold = bold
        if size:
            run.font.size = Pt(size)
        if color:
            run.font.color.rgb = color
    return p


def _set_widths(table, widths) -> None:
    """Fixed layout with explicit grid so every renderer honours the widths."""
    table.autofit = False
    tbl_pr = table._tbl.tblPr
    layout = OxmlElement("w:tblLayout")
    layout.set(qn("w:type"), "fixed")
    tbl_pr.append(layout)
    tbl_w = tbl_pr.find(qn("w:tblW"))
    if tbl_w is None:
        tbl_w = OxmlElement("w:tblW")
        tbl_pr.append(tbl_w)
    tbl_w.set(qn("w:w"), str(sum(int(w.pt * 20) for w in widths)))
    tbl_w.set(qn("w:type"), "dxa")
    for grid_col, w in zip(table._tbl.tblGrid.findall(qn("w:gridCol")), widths):
        grid_col.set(qn("w:w"), str(int(w.pt * 20)))
    for row in table.rows:
        for cell, w in zip(row.cells, widths):
            cell.width = w


def _borders(table) -> None:
    borders = OxmlElement("w:tblBorders")
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        el = OxmlElement(f"w:{edge}")
        el.set(qn("w:val"), "single")
        el.set(qn("w:sz"), "6")
        el.set(qn("w:color"), "000000")
        borders.append(el)
    table._tbl.tblPr.append(borders)


def _page_header(section) -> None:
    """Logo at the top right of every page."""
    logo = section.header.paragraphs[0]
    logo.alignment = RIGHT
    logo.add_run().add_picture(str(STATIC_DIR / "logo.png"), width=Pt(52))


def _intro(doc, quote: dict) -> None:
    title = doc.add_paragraph().add_run("Quotation")
    title.bold, title.font.size = True, Pt(18)

    customer = (quote.get("customers") or {}).get("company_name", "")
    intro = (quote.get("intro") or "").split("\n")
    lines = [
        (f"Customer : {customer}", f"ETS Ref No : {quote['ref_no']}"),
        (f"Kind Attn : {quote.get('kind_attn', '')}", f"Issue Status : {quote.get('issue_status', '')}"),
        (intro[0], f"Date : {format_date(quote['quote_date'])}"),
    ]
    for left, right in lines:
        p = doc.add_paragraph()
        p.paragraph_format.tab_stops.add_tab_stop(TEXT_WIDTH, WD_TAB_ALIGNMENT.RIGHT)
        p.add_run(f"{left}\t{right}")
    for line in intro[1:]:
        _para(doc, line, size=10.8)


def _items(doc, quote: dict) -> None:
    cur = quote.get("currency") or "INR"
    rows = table_rows(quote.get("quote_items", []))
    extra = part_columns(quote.get("quote_items", []))
    n_extra = len(extra)
    t = doc.add_table(rows=len(rows) + 2, cols=5 + n_extra)
    t.style = "Table Grid"
    _borders(t)
    _set_widths(t, [Pt(38), Pt(291 - 64 * n_extra), *[Pt(64)] * n_extra, Pt(27), Pt(76), Pt(71)])
    headings = ["Sl.No.", "Description", *[label for _, label in extra], "Qty", "Unit Price", "TotalPrice"]
    for i, h in enumerate(headings):
        cell = t.cell(0, i)
        _write(cell, h, CENTER, bold=True)
        _shade(cell, HEADER_FILL)
    for n, r in enumerate(rows, start=1):
        _write(t.cell(n, 0), str(r["sl_no"]), CENTER)
        _write(t.cell(n, 1), r["description"])
        for j, (key, _) in enumerate(extra):
            _write(t.cell(n, 2 + j), r.get(key) or "", CENTER)
        if r["span"] == 0:
            continue
        for col, text, align in ((2 + n_extra, qty(r["qty"]), CENTER), (3 + n_extra, money(r["unit_price"], cur), RIGHT),
                                 (4 + n_extra, money(r["total"], cur), RIGHT)):
            cell = t.cell(n, col)
            if r["span"] > 1:
                cell = cell.merge(t.cell(n + r["span"] - 1, col))
            _write(cell, text, align)
    _write(t.cell(len(rows) + 1, 4 + n_extra), money(quote.get("subtotal"), cur), RIGHT, bold=True)

    words = doc.add_table(rows=1, cols=2)
    _set_widths(words, [Pt(39), Pt(464)])
    _write(words.cell(0, 0), cur, CENTER)
    _write(words.cell(0, 1), quote.get("amount_in_words", ""))


def _terms(doc, quote: dict, company: dict) -> None:
    terms = quote.get("terms") or []
    if not terms:
        return
    _para(doc, "Terms and Conditions:", bold=True, space_before=24)
    t = doc.add_table(rows=0, cols=2)
    for i, term in enumerate(terms, start=1):
        first, *extra = term.split("\n")
        row = t.add_row()
        _write(row.cells[0], str(i), RIGHT)
        _write(row.cells[1], first)
        for line in extra:
            row = t.add_row()
            _write(row.cells[1], line, bold=True)
    _set_widths(t, [Pt(35), Pt(468)])
    if company.get("closing_line"):
        _para(doc, company["closing_line"], indent=Pt(39))


def _signature(doc, company: dict) -> None:
    _para(doc, f"For {company.get('signatory_name') or company.get('name', '')} ,", space_before=22)
    _para(doc)
    _para(doc, "Authorised Signatory")
    if company.get("system_generated_note"):
        _para(doc, company["system_generated_note"], indent=Pt(57))


def _page_footer(section, company: dict) -> None:
    """Company name, address, contacts and GST at the bottom of every page."""
    footer = section.footer
    name = footer.paragraphs[0]
    name.alignment = CENTER
    run = name.add_run(f"{company.get('name', '')},")
    run.font.size, run.font.color.rgb = Pt(9.3), NAVY

    addr = _para(footer, align=CENTER)
    pos, text = 0, company.get("footer_address", "")
    for m in ORDINAL_RE.finditer(text):
        for chunk, sup in ((text[pos:m.start(2)], False), (m.group(2), True)):
            run = addr.add_run(chunk)
            run.font.size, run.font.color.rgb, run.font.superscript = Pt(9), NAVY, sup
        pos = m.end(2)
    run = addr.add_run(text[pos:])
    run.font.size, run.font.color.rgb = Pt(9), NAVY

    _para(footer, f"M {company.get('phone', '')} - E: {company.get('emails', '')}", size=9.9,
          align=CENTER, color=NAVY)
    _para(footer, f"GST NO: {company.get('gst_no', '')}", size=9, align=CENTER,
          color=RGBColor(0x0E, 0x28, 0x41))


def bom_annexure(doc, quote: dict) -> None:
    """'Annexure: Bill of Materials' on a new page; prices in INR; the margin is never printed."""
    bom = quote.get("bom") or []
    if not (quote.get("show_bom") and bom):
        return
    heading = doc.add_paragraph()
    heading.paragraph_format.page_break_before = True
    heading.paragraph_format.space_after = Pt(8)
    run = heading.add_run("Annexure: Bill of Materials")
    run.bold, run.font.size, run.font.color.rgb = True, Pt(12), RGBColor(0x1F, 0x38, 0x64)
    t = doc.add_table(rows=len(bom) + 2, cols=8)
    t.style = "Table Grid"
    _borders(t)
    _set_widths(t, [Pt(w) for w in (30, 62, 132, 68, 54, 34, 56, 59)])
    for i, h in enumerate(["Sl No", "ETS Part No", "Description", "Material Part No", "Category", "Qty",
                           "Unit Price (INR)", "Total (INR)"]):
        _write(t.cell(0, i), h, CENTER, bold=True)
        _shade(t.cell(0, i), HEADER_FILL)
    for n, b in enumerate(bom, start=1):
        for col, text, align in ((0, str(b["sl_no"]), CENTER), (1, b.get("ets_part_no") or "", LEFT),
                                 (2, b.get("description") or "", LEFT), (3, b.get("material_part_no") or "", LEFT),
                                 (4, b.get("category") or "", LEFT), (5, qty(b.get("qty")), CENTER),
                                 (6, money(b.get("unit_price"), "INR"), RIGHT), (7, money(b.get("total"), "INR"), RIGHT)):
            _write(t.cell(n, col), text, align)
    _write(t.cell(len(bom) + 1, 2), "BOM Total", LEFT, bold=True)
    _write(t.cell(len(bom) + 1, 7), money(quote.get("bom_total") or 0, "INR"), RIGHT, bold=True)


def quote_docx(quote: dict, company: dict) -> bytes:
    if quote.get("format") == "detailed":
        from app.services.docx_detailed import detailed_docx
        return detailed_docx(quote, company)
    quote = {**quote, "terms": fill_placeholders(quote.get("terms") or [], quote)}
    doc = Document()
    section = doc.sections[0]
    section.page_width, section.page_height = Mm(210), Mm(297)
    section.left_margin = section.right_margin = Pt(46)
    section.top_margin, section.bottom_margin = Pt(82), Pt(78)
    section.header_distance, section.footer_distance = Pt(24), Pt(18)
    normal = doc.styles["Normal"]
    normal.font.name, normal.font.size = "Calibri", Pt(9.9)
    normal.paragraph_format.space_after = Pt(0)
    normal.paragraph_format.line_spacing = 1.1

    _page_header(section)
    _page_footer(section, company)
    _intro(doc, quote)
    _para(doc)
    _items(doc, quote)
    _terms(doc, quote, company)
    _signature(doc, company)
    bom_annexure(doc, quote)

    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()
