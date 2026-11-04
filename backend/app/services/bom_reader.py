"""Read Bill of Materials rows from an Excel sheet (.xlsx or .xls)."""
import re
from pathlib import Path

from app.services.quote_reader import _from_xls, _from_xlsx, parse_number

NOT_EXCEL = "Upload an Excel file (.xlsx or .xls). You can start from the BOM template."
# Column -> heading pattern; checked in this order so "Unit Price" isn't taken as "Total Price".
HEADINGS = [("ets_part_no", r"\bets\b"), ("material_part_no", r"material|mpn|mfr|manufacturer|vendor part"),
            ("description", r"desc"), ("qty", r"^(qty|quantity|nos?)\b"), ("total", r"total|amount"),
            ("unit_price", r"unit|rate|price"), ("category", r"categ|type|group"), ("sl_no", r"^(s\.?\s*no|sl|sr)")]


def _columns(row: list) -> dict[str, int] | None:
    texts = [(c or "").lower().strip() for c in row]
    cols: dict[str, int] = {}
    for key, pattern in HEADINGS:
        for i, t in enumerate(texts):
            if t and i not in cols.values() and re.search(pattern, t):
                cols[key] = i
                break
    return cols if ("description" in cols or "ets_part_no" in cols) and len(cols) >= 2 else None


def read_bom(filename: str, content: bytes) -> list[dict]:
    ext = Path(filename or "").suffix.lower()
    if ext not in (".xlsx", ".xls"):
        raise ValueError(NOT_EXCEL)
    try:
        _, grids = (_from_xlsx if ext == ".xlsx" else _from_xls)(content)
    except Exception:
        raise ValueError("This Excel file couldn't be opened. Check it opens normally, then try again.")
    grid = grids[0]
    start = next(((i, c) for i, row in enumerate(grid) if (c := _columns(row))), None)
    if start is None:
        raise ValueError("No BOM heading row found. Use headings like ETS Part Number, Description, Qty, Unit Price.")
    h, cols = start
    rows = []
    for row in grid[h + 1:]:
        cell = lambda k: (row[cols[k]] or "") if k in cols and cols[k] < len(row) else ""
        text = {k: cell(k).strip() for k in ("ets_part_no", "description", "material_part_no", "category")}
        qty, price, total = parse_number(cell("qty")), parse_number(cell("unit_price")), parse_number(cell("total"))
        if price is None and total is not None and qty:
            price = total / qty
        if not any(text.values()) and qty is None and price is None:
            continue
        rows.append({"sl_no": len(rows) + 1, **text, "qty": qty, "unit_price": price})
    if not rows:
        raise ValueError("No BOM rows found under the heading row.")
    return rows
