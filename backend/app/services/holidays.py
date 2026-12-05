"""Company holidays: a list of dates with names, uploaded from Excel/CSV or typed; not counted as leave days."""
import io
import re
from datetime import date, datetime

from fastapi import HTTPException
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill

from app.services.people import parse_date
from app.services.vendor_import import _cell, _rows

WEEKDAYS = {"monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
            "mon", "tue", "tues", "wed", "thu", "thur", "thurs", "fri", "sat", "sun"}
MONTH = re.compile(r"\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b", re.I)
FORMATS = ("%d-%b-%Y", "%d-%B-%Y", "%d %b %Y", "%d %B %Y", "%b %d %Y", "%B %d %Y", "%d-%b-%y", "%d %b %y",
           "%d.%m.%Y", "%d.%m.%y", "%Y/%m/%d")


def to_date(v) -> str | None:
    """ISO date from an Excel date or text like 26-01-2027, 26-Jan-2027, 26 January 2027, Jan 26, 2027."""
    if isinstance(v, (datetime, date)):
        return parse_date(v)
    s = _cell(v)
    if not s or not re.search(r"\d", s):
        return None
    if got := parse_date(s):
        return got
    s = re.sub(r"(\d)(st|nd|rd|th)\b", r"\1", s, flags=re.I)                 # 26th January
    s = re.sub(r"^\s*[A-Za-z]+day\s*,?\s*", "", s)                          # Monday, 26 Jan 2027
    s = " ".join(s.replace(",", " ").split())
    for f in FORMATS:
        try:
            return datetime.strptime(s, f).date().isoformat()
        except ValueError:
            continue
    return None


def list_holidays(db, start: str = "", end: str = "") -> list[dict]:
    q = db.table("holidays").select("*").order("on_date")
    if start:
        q = q.gte("on_date", start)
    if end:
        q = q.lte("on_date", end)
    return q.execute().data


def holiday_dates(db, start: date, end: date) -> set[str]:
    return {h["on_date"] for h in list_holidays(db, start.isoformat(), end.isoformat())}


def save(db, on_date: date, name: str, hid: str | None = None) -> dict:
    name = " ".join(name.split())
    if not name:
        raise HTTPException(422, "Give the holiday a name.")
    taken = [h for h in db.table("holidays").select("id, name").eq("on_date", on_date.isoformat()).execute().data
             if h["id"] != hid]
    if taken:
        raise HTTPException(409, f"{on_date.strftime('%d-%m-%Y')} is already a holiday ({taken[0]['name']}).")
    row = {"on_date": on_date.isoformat(), "name": name}
    if hid:
        got = db.table("holidays").update(row).eq("id", hid).execute().data
        if not got:
            raise HTTPException(404, "Holiday not found")
        return got[0]
    return db.table("holidays").insert(row).execute().data[0]


def delete(db, hid: str) -> None:
    db.table("holidays").delete().eq("id", hid).execute()


def read_file(content: bytes, filename: str) -> tuple[list[dict], list[str]]:
    """Each row with a date and some text: the text is the holiday's name. Header rows and day names are skipped."""
    if not filename.lower().endswith((".xlsx", ".xlsm", ".csv")):
        raise HTTPException(400, "Upload the holiday list as an Excel (.xlsx) or CSV file. Download the template to start.")
    out, problems, seen = [], [], {}
    for n, row in enumerate(_rows(content, filename), start=1):
        when, name, undated = None, "", ""
        for cell in row:
            text = _cell(cell)
            if not text:
                continue
            if when is None and (d := to_date(cell)):
                when = d
            elif text.lower().rstrip(".") in WEEKDAYS or re.fullmatch(r"[\d\s./-]+", text):
                continue  # the day of the week, a serial number
            elif re.search(r"\d", text) and MONTH.search(text) and len(text) <= 24:
                undated = undated or text  # looks like a date we can't read, e.g. with no year
            elif not name:
                name = " ".join(text.split())
        if when and name:
            if when in seen:
                problems.append(f"Row {n}: {when[8:]}-{when[5:7]}-{when[:4]} is listed twice; kept \"{seen[when]}\"")
                continue
            seen[when] = name
            out.append({"on_date": when, "name": name})
        elif name and undated and not when:
            problems.append(f"Row {n} ({name}): couldn't read the date \"{undated}\" (it needs a year); skipped")
    if not out:
        raise HTTPException(400, "No holidays found. Each row needs a date (with the year) and the holiday's name.")
    return out, problems


def import_holidays(db, rows: list[dict], replace: bool = False) -> dict:
    """Add new dates and rename changed ones. With replace, dates in the same years that the file leaves out go."""
    have = {h["on_date"]: h for h in list_holidays(db)}
    added, renamed, unchanged, removed = [], [], 0, []
    for r in rows:
        old = have.get(r["on_date"])
        if old is None:
            db.table("holidays").insert(r).execute()
            added.append(r["name"])
        elif old["name"] != r["name"]:
            db.table("holidays").update({"name": r["name"]}).eq("id", old["id"]).execute()
            renamed.append(r["name"])
        else:
            unchanged += 1
    if replace:
        years = {r["on_date"][:4] for r in rows}
        keep = {r["on_date"] for r in rows}
        for d, h in have.items():
            if d[:4] in years and d not in keep:
                db.table("holidays").delete().eq("id", h["id"]).execute()
                removed.append(h["name"])
    return {"added": added, "updated": renamed, "unchanged": unchanged, "removed": removed}


def xlsx(holidays: list[dict]) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "Holidays"
    ws.append(["Date", "Day", "Holiday"])
    for c in ws[1]:
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = PatternFill("solid", fgColor="17365D")
    for h in holidays:
        d = date.fromisoformat(h["on_date"])
        ws.append([d.strftime("%d-%m-%Y"), d.strftime("%A"), h["name"]])
    ws.column_dimensions["A"].width = 14
    ws.column_dimensions["B"].width = 12
    ws.column_dimensions["C"].width = 40
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def template_xlsx() -> bytes:
    return xlsx([{"on_date": "2027-01-26", "name": "Republic Day (sample: replace with your list)"}])
