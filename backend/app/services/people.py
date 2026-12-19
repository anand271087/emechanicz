"""People: staff records (contact, DOB, emergency contact, joining date, team), linked to a login if they have one.

Excel import/export works like the Vendor list: matched by name, merge or overwrite, template to download.
"""
import io
import re
from datetime import date, datetime

from fastapi import HTTPException
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill

from app.schemas.leave import PersonIn
from app.services.vendor_import import _cell, _norm, _rows

COLUMNS = [("Name", "name"), ("Employee ID", "employee_code"), ("Team", "team"), ("Designation", "designation"), ("Phone", "phone"),
           ("Email", "email"), ("Address", "address"), ("Date of birth", "dob"), ("Blood group", "blood_group"),
           ("Emergency contact", "emergency_contact"), ("Joining date", "joining_date"), ("Notes", "notes")]
WIDTHS = [26, 16, 16, 20, 16, 26, 44, 14, 11, 30, 14, 24]
HEADINGS = {
    "name": ["name", "employeename", "personname", "fullname", "staffname", "resource", "resourcename"],
    "employee_code": ["employeeid", "empid", "employeecode", "empcode", "employeeno", "empno", "staffid", "staffno"],
    "team": ["team", "department", "dept", "group"],
    "designation": ["designation", "role", "title", "position"],
    "phone": ["phone", "mobile", "phoneno", "mobileno", "contactno", "contactnumber", "phonenumber"],
    "email": ["email", "emailid", "mail"],
    "address": ["address", "residentialaddress", "homeaddress"],
    "dob": ["dob", "dateofbirth", "birthdate", "birthday"],
    "emergency_contact": ["emergencycontact", "emergencycontactnumber", "emergencyno", "emergencycontactno",
                          "emergencynumber", "emergency"],
    "joining_date": ["joiningdate", "dateofjoining", "doj", "joinedon", "joined"],
    "blood_group": ["bloodgroup", "blood", "bg"],
    "notes": ["notes", "remarks"],
}
DATE_FIELDS = ("dob", "joining_date")


def _key(name: str) -> str:
    return " ".join((name or "").lower().split())


# ---- records ----------------------------------------------------------------------------------

def list_people(db) -> list[dict]:
    return db.table("people").select("*").order("name").execute().data


def _check(db, body: PersonIn, exclude_id: str | None = None) -> None:
    for p in db.table("people").select("id, name, user_id").execute().data:
        if p["id"] == exclude_id:
            continue
        if _key(p["name"]) == _key(body.name):
            raise HTTPException(409, f'"{body.name}" is already in the People list')
        if body.user_id and p.get("user_id") == body.user_id:
            raise HTTPException(409, f"That login is already linked to {p['name']}")


def _row(body: PersonIn) -> dict:
    d = body.model_dump()
    for f in DATE_FIELDS:
        d[f] = d[f].isoformat() if d[f] else None
    for f in ("employee_code", "team", "designation", "phone", "email", "address", "blood_group", "emergency_contact", "notes"):
        d[f] = " ".join(d[f].split()) if f in ("employee_code", "team", "blood_group") else d[f].strip()
    return d


def create_person(db, body: PersonIn) -> dict:
    _check(db, body)
    return db.table("people").insert(_row(body)).execute().data[0]


def update_person(db, pid: str, body: PersonIn) -> dict:
    _check(db, body, exclude_id=pid)
    rows = db.table("people").update(_row(body)).eq("id", pid).execute().data
    if not rows:
        raise HTTPException(404, "Person not found")
    return rows[0]


def delete_person(db, pid: str) -> None:
    if db.table("leave_requests").select("id").eq("person_id", pid).limit(1).execute().data:
        raise HTTPException(409, "This person has leave records. Mark them as left (not active) instead.")
    db.table("people").delete().eq("id", pid).execute()


# ---- Excel ------------------------------------------------------------------------------------

def parse_date(v) -> str | None:
    """Excel dates, or text like 21-05-1990, 21/5/90, 1990-05-21. None for blanks and anything unreadable."""
    if isinstance(v, datetime):
        return v.date().isoformat()
    if isinstance(v, date):
        return v.isoformat()
    t = _cell(v)
    m = re.fullmatch(r"(\d{4})[./-](\d{1,2})[./-](\d{1,2})", t)
    if m:
        y, mo, d = (int(g) for g in m.groups())
    else:
        m = re.fullmatch(r"(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})", t)
        if not m:
            return None
        d, mo, y = (int(g) for g in m.groups())
        y = y + (1900 if y > 30 else 2000) if y < 100 else y
    try:
        return date(y, mo, d).isoformat()
    except ValueError:
        return None


def read_people(content: bytes, filename: str) -> tuple[list[dict], list[str]]:
    """People from the sheet (only the columns it has) and problems found, e.g. unreadable dates."""
    if not filename.lower().endswith((".xlsx", ".xlsm", ".csv")):
        raise HTTPException(400, "Upload the people list as an Excel (.xlsx) or CSV file. Download the template to start.")
    rows = _rows(content, filename)
    header, cols = None, {}
    for i, row in enumerate(rows[:20]):
        found = {}
        for j, cell in enumerate(row):
            k = _norm(cell)
            for field, words in HEADINGS.items():
                if k in words and field not in found:
                    found[field] = j
                    break
        if "name" in found:
            header, cols = i, found
            break
    if header is None:
        raise HTTPException(400, 'No "Name" column found. Use the template, or add a header row with Name.')
    out, problems, seen = [], [], set()
    for n, r in enumerate(rows[header + 1:], start=header + 2):
        raw = {f: (r[j] if j < len(r) else None) for f, j in cols.items()}
        name = " ".join(_cell(raw["name"]).split())
        if not name or _key(name) in seen:
            continue
        seen.add(_key(name))
        p = {"name": name}
        for f, v in raw.items():
            if f == "name":
                continue
            if f in DATE_FIELDS:
                p[f] = parse_date(v)
                if p[f] is None and _cell(v):
                    problems.append(f"Row {n} ({name}): couldn't read {f.replace('_', ' ')} \"{_cell(v)}\"; left as it was")
                    del p[f]
            else:
                p[f] = " ".join(_cell(v).split()) if f in ("employee_code", "team", "blood_group") else _cell(v)
        out.append(p)
    if not out:
        raise HTTPException(400, "No people found under the header row.")
    return out, problems


def import_people(db, people: list[dict], overwrite: bool = False) -> dict:
    """Add new names; for saved ones take the filled cells (merge) or every column the file has (overwrite)."""
    saved = {_key(p["name"]): p for p in list_people(db)}
    added, updated, unchanged = [], [], 0
    for p in people:
        hit = saved.get(_key(p["name"]))
        if hit is None:
            blank = {f: "" for _, f in COLUMNS if f not in DATE_FIELDS}
            row = db.table("people").insert({**blank, "dob": None, "joining_date": None, **p}).execute().data[0]
            saved[_key(p["name"])] = row
            added.append(row["name"])
            continue
        changes = {}
        for f, val in p.items():
            if f == "name" or not (val or overwrite):
                continue
            val = val if val or f not in DATE_FIELDS else None
            if val != hit.get(f) and not (val in ("", None) and hit.get(f) in ("", None)):
                changes[f] = val
        if changes:
            db.table("people").update(changes).eq("id", hit["id"]).execute()
            hit.update(changes)
            updated.append(hit["name"])
        else:
            unchanged += 1
    return {"added": added, "updated": updated, "unchanged": unchanged}


def _sheet(rows: list[list]) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "People"
    ws.append([h for h, _ in COLUMNS])
    for c in ws[1]:
        c.font = Font(bold=True)
        c.fill = PatternFill("solid", fgColor="A6C9EC")
    for r in rows:
        ws.append(r)
    for n, width in enumerate(WIDTHS):
        ws.column_dimensions[chr(ord("A") + n)].width = width
    ws.freeze_panes = "B2"
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _dmy(iso: str | None) -> str:
    return "-".join(reversed(iso.split("-"))) if iso else ""


def template_xlsx() -> bytes:
    return _sheet([["Sample Person", "ETS010624001", "Design", "Design Engineer", "9800000000", "sample@example.com",
                    "12, 2nd Main, Bangalore 560016", "21-05-1995", "O+", "Parent: 9800000001", "01-06-2024",
                    "Delete this sample row"]])


def export_xlsx(people: list[dict]) -> bytes:
    """Everyone with every column (dates as DD-MM-YYYY): edit in Excel and upload back with overwrite."""
    return _sheet([[_dmy(p.get(f)) if f in DATE_FIELDS else p.get(f) or "" for _, f in COLUMNS] for p in people])
