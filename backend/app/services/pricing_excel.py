"""Cost sheet ⇄ Excel, in the layout of eMechanicz's fixture cost sheets (columns B–J, parts table from row 5).

The export keeps live formulas (Total = Qty × Unit Price, SUM, cost, margin, selling price) so the file can be
reworked in Excel, and reading it back (or any sheet in that layout) gives the same cost sheet.
"""
import io
import zipfile
import re

from fastapi import HTTPException
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils.exceptions import InvalidFileException

from app.schemas.pricing import PricingExtra, PricingHeader, PricingRow, PricingSheet

NOT_EXCEL = "Upload the cost sheet as an Excel .xlsx file."

COLUMNS = ["Particulars", "Material", "Part No", "Vendor", "Qty", "Unit Price", "Total Price", "Received", "Comments"]
FIELDS = ["particulars", "material", "part_no", "vendor", "qty", "unit_price", None, "received", "comments"]
FIRST_COL = 2  # column B
WIDTHS = {"B": 68, "C": 20, "D": 14, "E": 29, "F": 10, "G": 14, "H": 15, "I": 17, "J": 24}

THIN = Side(style="thin", color="808080")
BOX = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
BOLD = Font(name="Calibri", size=11, bold=True)
NORMAL = Font(name="Calibri", size=11)
HEAD_FILL = PatternFill("solid", fgColor="A6C9EC")
SUB_FILL = PatternFill("solid", fgColor="FFFF00")
PRICE_FILL = PatternFill("solid", fgColor="E4EEF9")
MONEY = "#,##0.00"

# Header fields: label text in the sheet (lower-case, start of cell) → field.
HEADER_LABELS = [("project name", "project_name"), ("fixture type", "fixture_type"), ("module no", "module_no"),
                 ("prepared by", "prepared_by"), ("checked by", "checked_by"), ("issued by", "issued_by"),
                 ("disused by", "issued_by"), ("project owner", "project_owner"), ("contact", "contact"),
                 ("qty", "qty")]
EXTRAS_TITLE = "Pricing (internal)"
COST_LABEL = "Cost per fixture"
MARGIN_PCT_LABEL = "Margin %"


def _is_main_section(text: str) -> bool:
    """'1: Mechanical Parts' is a main heading; 'A.Aluminium parts' is a sub-heading (yellow in the sheet)."""
    return bool(re.match(r"\s*\d", text))


def write_xlsx(sheet: PricingSheet) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = (sheet.header.module_no or "Cost sheet")[:31].replace("/", "-") or "Cost sheet"
    for col, width in WIDTHS.items():
        ws.column_dimensions[col].width = width
    h = sheet.header

    def put(addr, value, font=BOLD, fill=None, fmt=None, align=None):
        c = ws[addr]
        c.value = value
        c.font, c.border = font, BOX
        if fill:
            c.fill = fill
        if fmt:
            c.number_format = fmt
        if align:
            c.alignment = Alignment(horizontal=align, vertical="center", wrap_text=True)
        return c

    # Rows 1–3: the same header blocks as the original sheet.
    for col in "BCDEFGHIJ":
        for r in (1, 2, 3):
            put(f"{col}{r}", None)
    put("B1", f"Project Name: {h.project_name}")
    put("C1", "Fixture Type")
    put("E1", h.fixture_type, align="left")
    put("B2", f"Prepared By: {h.prepared_by}")
    put("C2", "Module No")
    ws.merge_cells("D2:F2")
    put("D2", h.module_no)
    put("G2", f"Checked By: {h.checked_by}")
    put("B3", f"Issued By: {h.issued_by}")
    put("C3", "Contact")
    put("D3", h.contact)
    put("E3", "Project Owner")
    put("F3", h.project_owner)
    put("G3", "QTY")
    put("H3", h.qty, align="center")

    ws.merge_cells("B4:J4")
    put("B4", f"{h.fixture_type or 'Fixture'} Bom Details.", font=Font(name="Calibri", size=18, bold=True),
        align="center")
    ws.row_dimensions[4].height = 24

    for i, name in enumerate(COLUMNS):
        c = ws.cell(row=5, column=FIRST_COL + i, value=name)
        c.font, c.border, c.fill = BOLD, BOX, HEAD_FILL
        c.alignment = Alignment(horizontal="center")

    r = 6
    for row in sheet.rows:
        if row.kind == "section":
            for i in range(len(COLUMNS)):
                c = ws.cell(row=r, column=FIRST_COL + i)
                c.border = BOX
                if not _is_main_section(row.particulars):
                    c.fill = SUB_FILL
            c = ws.cell(row=r, column=FIRST_COL, value=row.particulars)
            c.font = BOLD
        else:
            for i, field in enumerate(FIELDS):
                c = ws.cell(row=r, column=FIRST_COL + i)
                c.border, c.font = BOX, NORMAL
                if field:
                    v = getattr(row, field)
                    c.value = v if v not in ("", None) else None
            ws.cell(row=r, column=7).number_format = MONEY
            total = ws.cell(row=r, column=8, value=f"=G{r}*F{r}")
            total.number_format = MONEY
            ws.cell(row=r, column=6).alignment = Alignment(horizontal="center")
        r += 1
    last_part_row = r - 1

    total_row = r
    put(f"G{total_row}", "Total")
    put(f"H{total_row}", f"=SUM(H6:H{last_part_row})" if last_part_row >= 6 else 0, fmt=MONEY)

    # Pricing block under the table: extras, cost, margin, selling price.
    r = total_row + 2
    put(f"B{r}", EXTRAS_TITLE, fill=HEAD_FILL)
    put(f"H{r}", "Amount", fill=HEAD_FILL, align="center")
    r += 1
    put(f"B{r}", "Material (parts total)", font=NORMAL)
    put(f"H{r}", f"=H{total_row}", font=NORMAL, fmt=MONEY)
    first_cost = r
    for e in sheet.extras:
        r += 1
        put(f"B{r}", e.label, font=NORMAL)
        put(f"H{r}", e.amount, font=NORMAL, fmt=MONEY)
    cost_row = r + 1
    put(f"B{cost_row}", COST_LABEL)
    put(f"H{cost_row}", f"=SUM(H{first_cost}:H{cost_row - 1})", fmt=MONEY)
    pct_row = cost_row + 1
    put(f"B{pct_row}", MARGIN_PCT_LABEL, font=NORMAL)
    put(f"H{pct_row}", sheet.margin_percent, font=NORMAL, fmt="0.00")
    margin_row = pct_row + 1
    put(f"B{margin_row}", "Margin", font=NORMAL)
    put(f"H{margin_row}", f"=ROUND(H{cost_row}*H{pct_row}/100,2)", font=NORMAL, fmt=MONEY)
    sell_row = margin_row + 1
    put(f"B{sell_row}", "Selling price per fixture", fill=PRICE_FILL)
    put(f"H{sell_row}", f"=H{cost_row}+H{margin_row}", fill=PRICE_FILL, fmt=MONEY)
    put(f"B{sell_row + 1}", "Selling price × QTY", fill=PRICE_FILL)
    put(f"H{sell_row + 1}", f"=H{sell_row}*H3", fill=PRICE_FILL, fmt=MONEY)

    ws.freeze_panes = "C6"
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


# ---- reading ---------------------------------------------------------------------------------

def _text(v) -> str:
    if v is None:
        return ""
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return " ".join(str(v).split())


def _number(v) -> float | None:
    if v is None or (isinstance(v, str) and not v.strip()):
        return None
    if isinstance(v, (int, float)):
        return float(v)
    try:
        return float(str(v).replace(",", "").replace("₹", "").strip())
    except ValueError:
        return None


def _header_field(text: str):
    low = text.lower().replace(":", " ").strip()
    for label, field in HEADER_LABELS:
        if low.startswith(label):
            return field
    return None


def _read_header(grid: list[list]) -> PricingHeader:
    """Labels either carry their value ('Prepared By: Ganesh') or have it in the next filled cell to the right."""
    values: dict = {}
    for row in grid:
        for i, cell in enumerate(row):
            text = _text(cell)
            field = _header_field(text) if text else None
            if not field or field in values:
                continue
            if ":" in text and text.split(":", 1)[1].strip():
                values[field] = text.split(":", 1)[1].strip()
                continue
            for nxt in row[i + 1:]:
                if _text(nxt):
                    if not _header_field(_text(nxt)):
                        values[field] = nxt
                    break
    qty = _number(values.pop("qty", None))
    return PricingHeader(**{k: _text(v) for k, v in values.items()}, qty=qty if qty is not None else 1)


def read_xlsx(content: bytes) -> PricingSheet:
    try:
        wb = load_workbook(io.BytesIO(content), data_only=True)
    except (zipfile.BadZipFile, InvalidFileException, KeyError, OSError, ValueError, TypeError):
        raise HTTPException(400, NOT_EXCEL)
    for ws in wb.worksheets:
        grid = [list(r) for r in ws.iter_rows(values_only=True)]
        start = next(((ri, ci) for ri, row in enumerate(grid) for ci, v in enumerate(row)
                      if _text(v).lower() == "particulars"), None)
        if start:
            return _read_grid(grid, *start)
    raise HTTPException(422, 'No cost sheet found: expected a table with a "Particulars" column.')


def _read_grid(grid: list[list], head_row: int, first_col: int) -> PricingSheet:
    names = [_text(v).lower() for v in grid[head_row]]
    col = {}
    for field, title in zip(FIELDS, COLUMNS):
        if field:
            col[field] = next((i for i, n in enumerate(names) if n == title.lower()), None)
    col["particulars"] = first_col

    def get(row, field):
        i = col.get(field)
        return row[i] if i is not None and i < len(row) else None

    header = _read_header(grid[:head_row])
    rows: list[PricingRow] = []
    extras: list[PricingExtra] = []
    margin = 0.0
    r = head_row + 1
    while r < len(grid):
        row = grid[r]
        r += 1
        label = _text(get(row, "particulars"))
        if any(_text(v).lower() == "total" for v in row) and not label:
            break  # end of the parts table
        if label == EXTRAS_TITLE:
            break
        texts = {f: _text(get(row, f)) for f in ("material", "part_no", "vendor", "received", "comments")}
        qty, price = _number(get(row, "qty")), _number(get(row, "unit_price"))
        if not label and not any(texts.values()) and qty is None and price is None:
            continue
        if label and not any(texts.values()) and qty is None and price is None:
            rows.append(PricingRow(kind="section", particulars=label))
        else:
            rows.append(PricingRow(particulars=label, qty=qty if qty is None or qty >= 0 else None,
                                   unit_price=price if price is None or price >= 0 else None, **texts))
    # Our own export continues with the pricing block: extras until "Cost per fixture", then the margin %.
    amount_col = first_col + COLUMNS.index("Total Price")
    in_block = False
    for row in grid[r - 1:]:
        label = _text(row[first_col] if first_col < len(row) else None)
        amount = _number(row[amount_col]) if amount_col < len(row) else None
        if label == EXTRAS_TITLE:
            in_block = True
        elif not in_block or label in ("", COST_LABEL) or label.startswith("Material (parts total)"):
            continue
        elif label == MARGIN_PCT_LABEL:
            margin = amount or 0.0
            break
        else:
            extras.append(PricingExtra(label=label, amount=amount if amount is None or amount >= 0 else None))
    sheet = PricingSheet(header=header, rows=rows, margin_percent=min(max(margin, 0), 1000))
    if in_block:
        sheet.extras = extras
    return sheet
