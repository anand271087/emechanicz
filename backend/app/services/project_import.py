"""Read the project tracking sheet (stage groups on one row, their columns on the next) into projects.

Each row is a customer PO: customer, project name (one product per line), qty (one per line), PO no, amount,
PO date, project type, status, then per stage a start/end date and its sub-steps, and a remark.
Customers are matched by name (else added); the customer PO with the same number is linked (else added).
"""
import difflib
import io
import re
from datetime import date, datetime

from fastapi import HTTPException
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill

from app.schemas.project import ProjectImportRow, ProjectIn, ProjectItemIn, StageIn, StepIn
from app.services import projects as svc
from app.services.holidays import to_date
from app.services.ref_no import today_ist
from app.services.vendor_import import _cell

BASE = {  # field: heading words (normalised)
    "sno": ("sno", "s no", "sl no", "sr no", "no"),
    "customer": ("customer", "customer name", "client"),
    "title": ("project name", "project", "description", "product"),
    "qty": ("qty", "quantity"),
    "po_no": ("po no", "po number", "customer po", "po"),
    "amount": ("amount", "value", "po value", "po amount"),
    "po_date": ("po date", "date"),
    "project_type": ("project type", "type"),
    "status": ("status",),
    "remarks": ("remark", "remarks", "comments", "notes"),
}
TYPES = {"new": "new", "reuseable": "reusable", "reusable": "reusable", "service": "service",
         "buy and sell": "buy_and_sell", "buy & sell": "buy_and_sell", "trading": "buy_and_sell"}
STATUSES = {"completed": "completed", "done": "completed", "closed": "completed", "in progress": "in_progress",
            "inprogress": "in_progress", "wip": "in_progress", "on hold": "on_hold", "hold": "on_hold",
            "need to discuss": "on_hold", "cancelled": "cancelled", "not started": "not_started"}
SUFFIX = re.compile(r"\b(pvt|private|ltd|limited|llp|inc|co|company|india|i|p|the)\b")
NOT_NEEDED = ("no", "n/a", "na", "nil", "not required", "not applicable", "-")
DONE_WORDS = ("done", "yes", "completed", "complete", "ok", "finished", "received", "✓", "✔")


def _n(v) -> str:
    return " ".join(re.sub(r"[^\w\s&/]", " ", _cell(v).lower()).split())


def company_key(name: str) -> str:
    """Company identity without punctuation and words like Pvt / Ltd / India."""
    return " ".join(SUFFIX.sub(" ", _n(name)).split())


def find_company(keys: dict[str, dict], key: str) -> dict | None:
    """A saved company with this key, a very close spelling, or one name starting with the other (2+ words)."""
    if key in keys:
        return keys[key]
    close = difflib.get_close_matches(key, list(keys), n=1, cutoff=0.9)
    if close:
        return keys[close[0]]
    if len(key.split()) >= 2:
        starts = [k for k in keys if len(k.split()) >= 2 and (k.startswith(key + " ") or key.startswith(k + " "))]
        if len(starts) == 1:
            return keys[starts[0]]
    return None


def _date(v) -> str | None:
    if isinstance(v, (datetime, date)):
        return (v.date() if isinstance(v, datetime) else v).isoformat()
    return to_date(v)


def _num(v) -> float | None:
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return float(v)
    m = re.search(r"\d[\d,]*(?:\.\d+)?", _cell(v))
    return float(m.group().replace(",", "")) if m else None


def _po_no(v) -> str:
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return " ".join(_cell(v).split())


def _lines(v) -> list[str]:
    return [" ".join(x.split()) for x in _cell(v).replace("\r", "\n").split("\n") if x.strip()]


def _layout(ws) -> tuple[int, dict[str, int], list[dict]]:
    """(header row, base columns, stages [{name, start, end, steps: [(col, name)]}]) found on the sheet."""
    rows = list(ws.iter_rows(min_row=1, max_row=min(ws.max_row, 15), values_only=True))
    hdr = next((i for i, r in enumerate(rows) if {"customer"} & {_n(c) for c in r}
                and any(_n(c).startswith("project") for c in r)), None)
    if hdr is None:
        raise HTTPException(400, 'No header row with "Customer" and "Project name" found. Download the template.')
    head = rows[hdr]
    group = rows[hdr - 1] if hdr > 0 else (None,) * len(head)
    width = max(len(head), len(group))
    base: dict[str, int] = {}
    stages: list[dict] = []
    current = None
    for c in range(width):
        h = _n(head[c]) if c < len(head) else ""
        g = _cell(group[c]).strip() if c < len(group) else ""
        if g:
            if _n(g) in BASE["remarks"]:
                base.setdefault("remarks", c)
                current = None
                continue
            current = {"name": " ".join(g.split()), "start": None, "end": None, "steps": []}
            stages.append(current)
        if current is None:
            for field, words in BASE.items():
                if h in words and field not in base:
                    base[field] = c
                    break
            continue
        if not h:
            continue
        if "start" in h:
            current["start"] = c
        elif "end" in h or "finish" in h:
            current["end"] = c
        else:
            current["steps"].append((c, " ".join(_cell(head[c]).split())))
    if "customer" not in base or "title" not in base:
        raise HTTPException(400, 'The sheet needs "Customer" and "Project name" columns.')
    return hdr, base, stages


def _template_name(name: str, template: list[dict]) -> str:
    """Use the saved stage's spelling when the sheet's group is the same stage (e.g. 'wiring ' → 'Wiring')."""
    k = _n(name)
    return next((t["name"] for t in template if _n(t["name"]) == k), name)


def _stage(st: dict, row: tuple, template: list[dict], project_status: str, today: str) -> StageIn:
    val = lambda c: row[c] if c is not None and c < len(row) else None  # noqa: E731
    start_raw, end_raw = val(st["start"]), val(st["end"])
    start, end = _date(start_raw), _date(end_raw)
    skipped = all(_n(v) in NOT_NEEDED for v in (start_raw, end_raw) if _cell(v)) and any(_cell(v) for v in (start_raw, end_raw))
    name = _template_name(st["name"], template)
    tmpl = next((t for t in template if t["name"] == name), {"steps": []})
    steps, notes = [], []
    seen = set()
    for c, step_name in st["steps"]:
        v = val(c)
        text = _cell(v).strip()
        done = bool(_date(v)) or any(w in _n(v).split() or _n(v) == w for w in DONE_WORDS)
        if not done and text and (m := re.findall(r"\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}", text)) and len(m) == 2:
            start, end = start or _date(m[0]), end or _date(m[1])  # "26-10-2026 to 6-11-2026"
        steps.append(StepIn(name=step_name, done=done, note="" if _date(v) or _n(v) in DONE_WORDS else text))
        seen.add(_n(step_name))
        if text and _n(text) in NOT_NEEDED:
            steps[-1].note = "Not needed"
    for s in tmpl["steps"]:  # steps the template has but the sheet doesn't
        if _n(s) not in seen:
            steps.append(StepIn(name=s))
    if skipped:
        status = "skipped"
    elif project_status == "completed" or (end and end < today) or (steps and all(s.done for s in steps)):
        status = "done"
    elif (start and start <= today) or any(s.done or s.note for s in steps):
        status = "in_progress"
    else:
        status = "not_started"
    return StageIn(name=name, status=status, start_on=start, end_on=end,
                   done_on=(end if status == "done" and end and end <= today else None),
                   steps=steps, notes="; ".join(notes))


def read_sheet(db, content: bytes, filename: str) -> list[dict]:
    """Projects found in the file, each with what will happen (customer and customer PO matched or new)."""
    if not filename.lower().endswith((".xlsx", ".xlsm")):
        raise HTTPException(400, "Upload the project list as an Excel (.xlsx) file. Download the template to start.")
    try:
        ws = load_workbook(io.BytesIO(content), data_only=True).active
    except Exception:
        raise HTTPException(400, "That file couldn't be read as Excel.")
    hdr, base, stage_cols = _layout(ws)
    template = svc.stage_template(db)
    today = today_ist().isoformat()
    customers = db.table("customers").select("id, company_name").execute().data
    ckeys = {company_key(c["company_name"]): c for c in customers}
    cpos = db.table("customer_pos").select("id, customer_id, po_no").execute().data
    existing = db.table("projects").select("id, customer_id, customer_po_no, title").execute().data
    new_customers: dict[str, str] = {}
    out = []
    for n, row in enumerate(ws.iter_rows(min_row=hdr + 2, values_only=True), start=hdr + 2):
        get = lambda f: row[base[f]] if f in base and base[f] < len(row) else None  # noqa: E731
        cname, lines = " ".join(_cell(get("customer")).split()), _lines(get("title"))
        if not cname or not lines:
            continue
        problems = []
        key = company_key(cname)
        match = ckeys.get(key)
        if not match and key:
            match = find_company(ckeys, key)
        if not match:
            new_customers.setdefault(key, cname)
        po_no = _po_no(get("po_no"))
        status_text = _n(get("status"))
        status = STATUSES.get(status_text, "not_started" if not status_text else "in_progress")
        remarks = [" ".join(_cell(get("remarks")).split())] if _cell(get("remarks")) else []
        if status_text == "need to discuss":
            remarks.insert(0, "Need to discuss")
        elif status_text and status_text not in STATUSES:
            remarks.insert(0, f"Status in sheet: {_cell(get('status')).strip()}")
        qtys = _lines(get("qty")) if isinstance(get("qty"), str) else ([_cell(get("qty"))] if _cell(get("qty")) else [])
        items, delivered = [], None
        for q in list(qtys):
            if "deliver" in q.lower():
                delivered = _num(q)
                qtys.remove(q)
        for i, line in enumerate(lines):
            items.append(ProjectItemIn(description=line[:500], qty=_num(qtys[i]) if i < len(qtys) else None))
        if delivered is not None and items and items[-1].qty is not None:
            items[-1].delivered_qty = min(delivered, items[-1].qty)
        po_date = _date(get("po_date"))
        if _cell(get("po_date")) and not po_date:
            problems.append(f"couldn't read the PO date \"{_cell(get('po_date'))}\"")
        title = lines[0] if len(lines) == 1 else f"{lines[0]} (+{len(lines) - 1} more)"
        cpo = next((c for c in cpos if match and c["customer_id"] == match["id"] and svc._key(c["po_no"]) == svc._key(po_no)),
                   None) if po_no else None
        dup = next((p for p in existing if match and p["customer_id"] == match["id"] and po_no
                    and svc._key(p["customer_po_no"]) == svc._key(po_no)), None)
        stages = [_stage(st, row, template, status, today) for st in stage_cols]
        names = {svc._key(s.name) for s in stages}
        stages += [StageIn(name=t["name"], steps=[StepIn(name=x) for x in t["steps"]],
                           status="done" if status == "completed" else "not_started")
                   for t in template if svc._key(t["name"]) not in names]
        order = {svc._key(t["name"]): i for i, t in enumerate(template)}
        stages.sort(key=lambda s: order.get(svc._key(s.name), len(order)))
        amount = _num(get("amount"))
        out.append({
            "row": n, "title": title, "customer": match["company_name"] if match else cname,
            "customer_id": match["id"] if match else None, "new_customer": not match,
            "po_no": po_no, "po_date": po_date, "amount": amount, "customer_po_id": cpo["id"] if cpo else None,
            "new_customer_po": bool(po_no and not cpo), "status": status,
            "project_type": TYPES.get(_n(get("project_type")), "new" if not _cell(get("project_type")) else "other"),
            "items": [i.model_dump() for i in items], "stages": [s.model_dump(mode="json") for s in stages],
            "remarks": "; ".join(remarks), "problems": problems,
            "duplicate": bool(dup), "skip": "Already in Project Tracking (same customer and PO no)" if dup else "",
        })
    if not out:
        raise HTTPException(400, "No projects found under the header row.")
    return out


CPO_STATUS = {"completed": "closed", "in_progress": "in_progress", "on_hold": "on_hold", "cancelled": "cancelled"}


def save(db, rows: list[ProjectImportRow], user_id: str) -> dict:
    """Save reviewed rows: add missing customers (grouping spellings) and customer POs, then the projects."""
    added, skipped, customers_added, cpos_added = [], [], 0, 0
    ckeys = {company_key(c["company_name"]): c for c in db.table("customers").select("id, company_name").execute().data}
    for r in rows:
        cid = r.customer_id
        if cid and not db.table("customers").select("id").eq("id", cid).execute().data:
            raise HTTPException(422, f"{r.title}: the customer picked isn't saved any more.")
        if not cid:
            match = find_company(ckeys, company_key(r.customer))
            if match:
                cid = match["id"]
            else:
                made = db.table("customers").insert({"company_name": " ".join(r.customer.split())}).execute().data[0]
                ckeys[company_key(made["company_name"])] = made
                cid = made["id"]
                customers_added += 1
        po_no = r.po_no.strip()
        if po_no and any(p["customer_id"] == cid and svc._key(p["customer_po_no"]) == svc._key(po_no)
                         for p in db.table("projects").select("customer_id, customer_po_no").execute().data):
            skipped.append(r.title)
            continue
        cpo_id = None
        if po_no:
            saved = [c for c in db.table("customer_pos").select("id, po_no").eq("customer_id", cid).execute().data
                     if svc._key(c["po_no"]) == svc._key(po_no)]
            if saved:
                cpo_id = saved[0]["id"]
            else:
                cpo_id = db.table("customer_pos").insert({
                    "customer_id": cid, "po_no": po_no, "po_date": r.po_date.isoformat() if r.po_date else None,
                    "project_name": r.title, "description": "", "amount": r.amount, "currency": "INR",
                    "status": CPO_STATUS.get(r.status, "received"), "notes": "Added by the project list upload",
                    "created_by": user_id}).execute().data[0]["id"]
                cpos_added += 1
        body = ProjectIn(title=r.title, customer_id=cid, customer_po_id=cpo_id, customer_po_no=po_no, po_date=r.po_date,
                         amount=r.amount, project_type=r.project_type, status=r.status, remarks=r.remarks,
                         items=r.items, stages=r.stages)
        svc.create(db, body, user_id)
        added.append(r.title)
    return {"added": added, "skipped": skipped, "customers_added": customers_added, "customer_pos_added": cpos_added}


def template_xlsx(db) -> bytes:
    """The sheet layout with the saved stages: stage names over their columns, a sample row."""
    stages = svc.stage_template(db)
    base = ["S.No", "Customer", "Project name", "Qty", "PO No", "Amount", "PO date", "Project type", "Status"]
    wb = Workbook()
    ws = wb.active
    ws.title = "Projects"
    top, head = [""] * len(base), list(base)
    groups = []
    for s in stages:
        first = len(head) + 1
        head += ["Start date", "End date", *s["steps"]]
        top += [s["name"]] + [""] * (1 + len(s["steps"]))
        groups.append((first, len(head)))
    head.append("")
    top.append("Remark")
    ws.append(top)
    ws.append(head)
    sample = [1, "Sample Customer Pvt Ltd", "Manual test fixture\nSpare probe plate", "1\n2", "PO-12345", 150000,
              "15-11-2026", "New", "In progress"]
    ws.append(sample + ["15-11-2026", "20-11-2026"] + [""] * (len(head) - len(sample) - 3) + ["Delete this sample row"])
    navy, soft = PatternFill("solid", fgColor="17365D"), PatternFill("solid", fgColor="E4EEF9")
    for c in ws[1]:
        c.font, c.fill, c.alignment = Font(bold=True, color="FFFFFF"), navy, Alignment(horizontal="center")
    for c in ws[2]:
        c.font, c.fill, c.alignment = Font(bold=True), soft, Alignment(wrap_text=True, vertical="top")
    for a, b in groups:
        if b > a:
            ws.merge_cells(start_row=1, start_column=a, end_row=1, end_column=b)
    for col, w in (("B", 32), ("C", 40), ("E", 18)):
        ws.column_dimensions[col].width = w
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
