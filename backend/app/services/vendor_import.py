"""Vendor details from an Excel (.xlsx) or CSV file: one vendor per row, matched to saved vendors by name."""
import csv
import io
import re

from fastapi import HTTPException
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill

# Column -> header words that mean it (lower case, compared after removing spaces and punctuation).
FIELDS = {
    "name": ["vendorname", "name", "suppliername", "companyname", "vendor", "supplier", "company"],
    "address": ["address", "vendoraddress", "fulladdress"],
    "gstin": ["gstin", "gstno", "gst", "gstinuin", "gstnumber"],
    "state": ["state", "statename"],
    "contact_person": ["contactperson", "contact", "kindattn", "attn", "contactname"],
    "phone": ["phone", "mobile", "phoneno", "mobileno", "contactno", "phonenumber"],
    "email": ["email", "emailid", "mail", "emailaddress"],
    "payment_terms": ["paymentterms", "payment", "terms", "creditterms", "credit", "creditperiod"],
    "bank_details": ["bankdetails", "bank", "bankname", "bankaccount"],
    "notes": ["notes", "remarks", "note"],
    "specialisation": ["specialisation", "specialization", "proficiency", "category", "supplies", "products",
                       "speciality", "specialty", "expertise"],
    "location": ["location", "city", "place", "area"],
}
# Read too, then folded into the bank details.
EXTRA = {
    "account": ["acdetails", "accountdetails", "acno", "accountno", "accountnumber", "acnumber", "account"],
}
CREDIT_TERMS = ["Advance", "30 days", "45 days", "60 days", "90 days"]


def credit_terms(text: str) -> str:
    """Credit - 30 Days -> 30 days; Against PI / 100% advance -> Advance; anything else is kept as typed."""
    t = text.strip()
    low = t.lower()
    if re.search(r"\badvance\b|against\s*pi\b|\bpi\b", low):
        return "Advance"
    m = re.fullmatch(r"(?:credit|net)?\s*[-:]?\s*(\d+)\s*(?:days?)?", low)
    if m and f"{int(m.group(1))} days" in CREDIT_TERMS:
        return f"{int(m.group(1))} days"
    return t
TEMPLATE_HEADERS = ["Vendor name", "Address", "Specialisation", "GSTIN", "Location", "State", "Credit terms",
                    "Contact person", "Phone", "Email", "Bank details", "Notes"]


def _norm(v) -> str:
    return "".join(ch for ch in str(v or "").lower() if ch.isalnum())


def _rows(content: bytes, filename: str) -> list[list]:
    name = filename.lower()
    if name.endswith(".csv"):
        text = content.decode("utf-8-sig", errors="replace")
        return [row for row in csv.reader(io.StringIO(text))]
    if name.endswith((".xlsx", ".xlsm")):
        try:
            ws = load_workbook(io.BytesIO(content), read_only=True, data_only=True).active
        except Exception:
            raise HTTPException(400, "That Excel file couldn't be read. Save it as .xlsx and try again.")
        return [list(r) for r in ws.iter_rows(values_only=True)]
    raise HTTPException(400, "Upload the vendor list as an Excel (.xlsx) or CSV file. Download the template to start.")


def _cell(v) -> str:
    if v is None:
        return ""
    if isinstance(v, float) and v.is_integer():  # Excel keeps long numbers (phone, account no) as floats
        v = int(v)
    return str(v).strip()


def _header(rows: list[list]) -> tuple[int, dict[str, int]] | None:
    for i, row in enumerate(rows[:20]):  # the header row is the first one with a name column
        cols: dict[str, int] = {}
        for j, cell in enumerate(row):
            key = _norm(cell)
            for field, words in {**FIELDS, **EXTRA}.items():
                if key in words and field not in cols:
                    cols[field] = j
                    break
        if "name" in cols:
            return i, cols
    return None


def read_vendors(content: bytes, filename: str) -> list[dict]:
    found = _header(rows := _rows(content, filename))
    if found is None:
        raise HTTPException(400, 'No "Vendor name" column found. Use the template, or add a header row with Vendor name.')
    i, cols = found
    data = [r for r in rows[i + 1:] if cols["name"] < len(r) and _cell(r[cols["name"]])]
    # A heading whose column is empty while one column without a heading has values: the values were typed off to
    # the side (seen in a real vendor list: "Payment Terms" headed column F, the terms sat in column AC).
    headed = set(cols.values())
    loose = [j for j in range(max((len(r) for r in data), default=0))
             if j not in headed and any(j < len(r) and _cell(r[j]) for r in data)
             and not (j < len(rows[i]) and _cell(rows[i][j]))]
    empty = [f for f, j in cols.items() if not any(j < len(r) and _cell(r[j]) for r in data)]
    if len(loose) == 1 and len(empty) == 1:
        cols[empty[0]] = loose[0]
    get = lambda r, f: _cell(r[cols[f]]) if f in cols and cols[f] < len(r) else ""

    merged: dict[str, dict] = {}
    for r in data:
        v = {f: get(r, f) for f in FIELDS}
        v["gstin"] = v["gstin"].upper()
        account = get(r, "account")
        if account:
            v["bank_details"] = f"{v['bank_details']} A/c {account}".strip()
        v["payment_terms"] = credit_terms(v["payment_terms"])
        key = " ".join(v["name"].lower().split())
        if key not in merged:
            merged[key] = v
            continue
        # The same vendor on two rows (e.g. two bank accounts): keep both values.
        first = merged[key]
        for f, val in v.items():
            if f != "name" and val and val not in first[f].split("\n"):
                first[f] = f"{first[f]}\n{val}" if first[f] else val
    if not merged:
        raise HTTPException(400, "No vendors found under the header row.")
    return list(merged.values())


def import_vendors(db, vendors: list[dict]) -> dict:
    """Add new vendors; for ones already saved (same name), fill in the details the file has."""
    saved = {" ".join(v["name"].lower().split()): v for v in db.table("vendors").select("*").execute().data}
    added, updated, unchanged = [], [], 0
    for v in vendors:
        key = " ".join(v["name"].lower().split())
        hit = saved.get(key)
        if hit is None:
            row = db.table("vendors").insert(v).execute().data[0]
            saved[key] = row
            added.append(row["name"])
            continue
        changes = {f: val for f, val in v.items() if f != "name" and val and val != (hit.get(f) or "")}
        if changes:
            db.table("vendors").update(changes).eq("id", hit["id"]).execute()
            hit.update(changes)
            updated.append(hit["name"])
        else:
            unchanged += 1
    return {"added": added, "updated": updated, "unchanged": unchanged}


def template_xlsx() -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "Vendors"
    ws.append(TEMPLATE_HEADERS)
    for c in ws[1]:
        c.font = Font(bold=True)
        c.fill = PatternFill("solid", fgColor="A6C9EC")
    ws.append(["Sample Engineering Works", "12, 2nd Main, Peenya Industrial Area, Bangalore 560058", "Sheet metal",
               "29ABCDE1234F1Z5", "Peenya, Bangalore", "Karnataka", "30 days", "Mr. Kumar", "9800000000",
               "sales@example.com", "", "Delete this sample row"])
    for col, width in zip("ABCDEFGHIJKL", [32, 48, 22, 20, 20, 14, 14, 20, 16, 26, 30, 24]):
        ws.column_dimensions[col].width = width
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
