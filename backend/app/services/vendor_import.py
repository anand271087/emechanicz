"""Vendor details from an Excel (.xlsx) or CSV file: one vendor per row, matched to saved vendors by name."""
import csv
import io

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
    "payment_terms": ["paymentterms", "payment", "terms", "creditterms"],
    "bank_details": ["bankdetails", "bank", "bankaccount", "accountdetails"],
    "notes": ["notes", "remarks", "note"],
}
TEMPLATE_HEADERS = ["Vendor name", "Address", "GSTIN", "State", "Contact person", "Phone", "Email", "Payment terms",
                    "Bank details", "Notes"]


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


def read_vendors(content: bytes, filename: str) -> list[dict]:
    rows = _rows(content, filename)
    for i, row in enumerate(rows[:20]):  # the header row is the first one with a name column
        cols = {}
        for j, cell in enumerate(row):
            key = _norm(cell)
            for field, words in FIELDS.items():
                if key in words and field not in cols:
                    cols[field] = j
                    break
        if "name" in cols:
            break
    else:
        raise HTTPException(400, 'No "Vendor name" column found. Use the template, or add a header row with Vendor name.')
    out = []
    for row in rows[i + 1:]:
        get = lambda f: str(row[cols[f]]).strip() if f in cols and cols[f] < len(row) and row[cols[f]] is not None else ""
        if not get("name"):
            continue
        v = {f: get(f) for f in FIELDS}
        v["gstin"] = v["gstin"].upper()
        if v["phone"].endswith(".0"):  # Excel stores long numbers as floats
            v["phone"] = v["phone"][:-2]
        out.append(v)
    if not out:
        raise HTTPException(400, "No vendors found under the header row.")
    return out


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
    ws.append(["Sample Engineering Works", "12, 2nd Main, Peenya Industrial Area, Bangalore 560058", "29ABCDE1234F1Z5",
               "Karnataka", "Mr. Kumar", "9800000000", "sales@example.com", "30 days", "", "Delete this sample row"])
    for col, width in zip("ABCDEFGHIJ", [32, 48, 20, 14, 20, 16, 26, 16, 30, 24]):
        ws.column_dimensions[col].width = width
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
