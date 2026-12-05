"""Read existing vendor purchase orders (PDF, Excel, Word) into PO drafts to review before saving.

Built for the company's boxed PO layout (the YALE PO and the POs this app prints): PO no and date top right,
"Supplier" block on the left, an item table (Item No. / Description of Goods / Qty / Unit Price / Amount), a Note
row, Total (A), CGST/SGST or IGST, Grand Total and a Payment Terms row.
"""
import difflib
import io
import re
from pathlib import Path

from app.services.quote_import import customer_key
from app.services.quote_reader import READERS, UNSUPPORTED, Grid, _parse_date, parse_number

GSTIN = re.compile(r"\b(\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z])\b")
PO_NO = re.compile(r"\bP\.?\s*O\.?\s*(?:NO|Number|#)\.?\s*:?\s*(?:\|\s*)?(?P<v>[A-Za-z0-9][A-Za-z0-9/._-]*)", re.I)
TAX = re.compile(r"\b(?P<kind>CGST|SGST|IGST)\s*@?\s*(?P<pct>\d+(?:\.\d+)?)\s*%", re.I)
TERMS = re.compile(r"Payment\s*Terms?\s*:?\s*(?P<v>.+)", re.I)
SUPPLIER = re.compile(r"^(supplier|vendor|to)\s*:?$", re.I)
BLOCK_END = re.compile(r"^(kind\s*attn|item\b|sl\.?\s*no|s\.?\s*no|description|billing\s+address)", re.I)
COLUMNS = {  # checked in this order; a column is used once
    "desc": r"desc|particular",
    "hsn": r"hsn|sac",
    "part": r"part",
    "qty": r"^(qty|quantity)\b",
    "price": r"rate|price",
    "amount": r"amount|total|value",
    "unit": r"^(unit|uom)\b",
    "sl": r"^(item\s*no|sl|s\.?\s*no|sr|#)",
}


def _cells(grid: Grid):
    for r, row in enumerate(grid):
        for c, cell in enumerate(row):
            if cell:
                yield r, c, cell


def _pdf(content: bytes) -> tuple[list[str], list[Grid]]:
    """Lines and tables, keeping the line breaks inside cells (the supplier block is one cell in some PDFs)."""
    import pdfplumber

    lines, tables = [], []
    with pdfplumber.open(io.BytesIO(content)) as pdf:
        for page in pdf.pages:
            lines += [" ".join(l.split()) for l in (page.extract_text() or "").splitlines() if l.strip()]
            for t in page.extract_tables():
                tables.append([[None if c is None else "\n".join(" ".join(p.split()) for p in c.splitlines()).strip()
                                for c in row] for row in t])
    return lines, tables


def _vendor(tables: list[Grid]) -> dict:
    """Name, address, GSTIN and state from the cells under "Supplier"."""
    for grid in tables:
        hit = next(((r, c) for r, c, cell in _cells(grid) if SUPPLIER.match(cell.strip())), None)
        if not hit:
            continue
        r0, col = hit
        text: list[str] = []
        for row in grid[r0 + 1:]:
            cell = row[col] if col < len(row) else None
            if not cell:
                continue
            if BLOCK_END.match(cell.strip()):
                break
            text += [l.strip(" ,") for l in cell.splitlines() if l.strip(" ,")]
        if not text:
            continue
        joined = " ".join(text)
        gst = GSTIN.search(joined.upper())
        state = re.search(r"State\s*(?:Name)?\s*:\s*([A-Za-z ]+?)\s*(?:,|Code|$)", joined, re.I)
        address = [l for l in text[1:] if not re.search(r"GSTIN|State\s*(Name)?\s*:", l, re.I)]
        # A supplier cell read as one line: "Name #33, street…" → split at the first address-like part.
        name = text[0]
        if len(text) == 1:
            m = re.match(r"(.+?(?:Ltd\.?|Limited|LLP|Pvt\.?|Enterprises|Industries|Works|Company|Co\.))\s+(.+)", name)
            if m:
                name = m.group(1)
                address = [re.split(r"\s+GSTIN", m.group(2), flags=re.I)[0]]
        return {"name": name.strip(), "address": "\n".join(address).strip(),
                "gstin": gst.group(1) if gst else "", "state": state.group(1).strip() if state else ""}
    return {"name": "", "address": "", "gstin": "", "state": ""}


def _columns(row: list) -> dict[str, int] | None:
    texts = [(c or "").strip().lower() for c in row]
    cols: dict[str, int] = {}
    for key, pattern in COLUMNS.items():
        for i, t in enumerate(texts):
            if t and i not in cols.values() and re.search(pattern, t):
                if key == "unit" and "price" in t:
                    continue
                cols[key] = i
                break
    return cols if {"desc", "qty"} <= cols.keys() else None


def _items(tables: list[Grid]) -> tuple[list[dict], str, float | None, bool]:
    """Lines, the Note row's text, the printed Total (A), and whether an item table was found."""
    for grid in tables:
        for h, header in enumerate(grid):
            cols = _columns(header)
            if cols:
                break
        else:
            continue
        get = lambda row, key: (row[cols[key]] or "") if key in cols and cols[key] < len(row) else ""
        items: list[dict] = []
        note, total = "", None
        for row in grid[h + 1:]:
            first = next((c for c in row if c), "").strip()
            words = " ".join(c for c in row if c).lower()
            if re.match(r"note\b", first, re.I):
                note = "\n".join(c for c in row[1:] if c).strip()
                continue
            if re.search(r"\btotal\b", words):
                nums = [n for c in row if c and (n := parse_number(c)) is not None]
                if total is None and nums and "grand" not in words:
                    total = nums[-1]
                break
            desc = get(row, "desc").strip()
            qty, price = parse_number(get(row, "qty")), parse_number(get(row, "price"))
            amount = parse_number(get(row, "amount"))
            if not desc:
                continue
            if qty is None and price is None and amount is None:
                if items:  # wrapped description
                    items[-1]["description"] += "\n" + desc
                continue
            if price is None and qty and amount is not None:
                price = round(amount / qty, 2)
            if qty is None and amount is not None:
                qty, price = 1.0, amount
            items.append({"description": desc, "part_no": get(row, "part").strip(), "hsn": get(row, "hsn").strip(),
                          "unit": get(row, "unit").strip() or "Nos", "qty": qty, "unit_price": price,
                          "printed_amount": amount})
        return items, note, total, True
    return [], "", None, False


def _last_number(line: str) -> float | None:
    nums = re.findall(r"\d[\d,]*(?:\.\d+)?", line)
    return parse_number(nums[-1]) if nums else None


def parse(lines: list[str], tables: list[Grid]) -> dict:
    text = "\n".join(lines)
    po_no = next((m.group("v").strip(" .,") for l in lines if (m := PO_NO.search(l))), "")
    dated = next((l for l in lines if re.search(r"\bdate\b", l, re.I) and _parse_date(l)), None)
    po_date = _parse_date(dated or "") or next(
        (d for l in lines if not re.search(r"TIN|dt\.", l, re.I) and (d := _parse_date(l))), None)
    vendor = _vendor(tables)
    items, note, printed_sub, has_table = _items(tables)

    taxes = {m.group("kind").upper(): float(m.group("pct")) for m in TAX.finditer(text)}
    if "IGST" in taxes:
        split, gst = "igst", taxes["IGST"]
    elif taxes:
        split, gst = "cgst_sgst", taxes.get("CGST", 0) + taxes.get("SGST", taxes.get("CGST", 0))
    else:
        split, gst = "cgst_sgst", None
    terms = next((m.group("v").strip(" |") for l in lines if (m := TERMS.search(l))), "")
    grand = next((_last_number(l) for l in lines if re.search(r"grand\s*total", l, re.I)), None)

    sub = round(sum(round(i["qty"] * i["unit_price"], 2) for i in items
                    if i["qty"] is not None and i["unit_price"] is not None), 2)
    warnings = []
    if not po_no:
        warnings.append("No PO number found")
    if not po_date:
        warnings.append("No PO date found")
    if not vendor["name"]:
        warnings.append("No supplier found")
    if not has_table:
        warnings.append("No item table found")
    elif not items:
        warnings.append("The item table is empty")
    for n, it in enumerate(items, start=1):
        if it["qty"] is None or it["unit_price"] is None:
            warnings.append(f"Line {n}: qty or rate missing")
        elif it["printed_amount"] is not None and abs(it["printed_amount"] - it["qty"] * it["unit_price"]) > 1:
            warnings.append(f"Line {n}: printed amount {it['printed_amount']:,.2f} isn't qty × rate "
                            f"({it['qty'] * it['unit_price']:,.2f}); qty × rate is used")
    if gst is None:
        warnings.append("No GST found; 18% assumed")
    if grand is not None and gst is not None and abs(grand - sub * (1 + gst / 100)) > 1:
        warnings.append(f"Lines + GST come to {sub * (1 + gst / 100):,.2f} but the printed grand total is "
                        f"{grand:,.2f}. Check the rows.")
    return {"po_no": po_no, "po_date": po_date, "vendor": vendor, "items": items, "notes": note,
            "gst_percent": 18.0 if gst is None else gst, "tax_split": split, "payment_terms": terms,
            "printed_subtotal": printed_sub, "printed_grand_total": grand, "subtotal": sub, "warnings": warnings}


def read_po(filename: str, content: bytes) -> dict:
    """PO draft read from an uploaded file. Raises ValueError with a message for people."""
    ext = Path(filename or "").suffix.lower()
    if ext not in READERS:
        raise ValueError(UNSUPPORTED)
    try:
        lines, tables = (_pdf if ext == ".pdf" else READERS[ext])(content)
    except ValueError:
        raise
    except Exception:
        raise ValueError("This file couldn't be opened. Check it opens normally on your computer, then try again.")
    return parse(lines, tables)


def match_vendor(vendors: list[dict], read: dict) -> str | None:
    """The saved vendor this PO was for: same GSTIN, else the same or a very similar name."""
    if read.get("gstin"):
        hit = next((v for v in vendors if (v.get("gstin") or "").upper() == read["gstin"]), None)
        if hit:
            return hit["id"]
    key = customer_key(read.get("name") or "")
    if not key:
        return None
    best, score = None, 0.0
    for v in vendors:
        other = customer_key(v["name"] or "")
        s = 1.0 if other == key else difflib.SequenceMatcher(None, key, other).ratio()
        if s > score:
            best, score = v, s
    return best["id"] if best and score >= 0.88 else None
