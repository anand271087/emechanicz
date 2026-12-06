"""Material requests: anyone asks for something to be bought. There is no approval step: each line goes
straight onto the "Items to be procured" list, showing who asked and for which project. Buyers (admins and
members with the Vendor PO module) mark lines ordered (optionally against a vendor PO), received or cancelled."""
from datetime import datetime, timezone

from fastapi import HTTPException

from app.deps import CurrentUser
from app.schemas.material_request import MrIn, MrStatusIn, MrUpdateIn
from app.services.leave import my_person
from app.services.ref_no import today_ist
from app.services.users import creator_name, directory

T = "material_requests"
SELECT = "*, projects(id, title, customers(company_name)), purchase_orders(id, po_no, vendors(name))"


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def can_procure(user: CurrentUser) -> bool:
    return user.role == "admin" or "purchase_orders" in user.modules


def _open_projects(db) -> list[dict]:
    rows = db.table("projects").select("id, title, status, customers(company_name)").execute().data
    out = [{"id": p["id"], "title": p["title"], "customer": (p.get("customers") or {}).get("company_name", "")}
           for p in rows if p["status"] not in ("completed", "cancelled")]
    return sorted(out, key=lambda p: p["title"].lower())


def me(db, user: CurrentUser) -> dict:
    buyer = can_procure(user)
    pos = []
    if buyer:
        rows = db.table("purchase_orders").select("id, po_no, status, created_at, vendors(name)") \
            .order("created_at", desc=True).limit(300).execute().data
        pos = [{"id": p["id"], "po_no": p["po_no"], "vendor": (p.get("vendors") or {}).get("name", "")}
               for p in rows if p["status"] != "cancelled"]
    return {"can_procure": buyer, "can_issue": user.role == "admin" or "inventory" in user.modules,
            "today": today_ist().isoformat(), "projects": _open_projects(db), "pos": pos}


def _shape(r: dict, names: dict) -> dict:
    pr = r.pop("projects", None) or {}
    po = r.pop("purchase_orders", None) or {}
    today = today_ist().isoformat()
    open_ = r["status"] in ("to_procure", "ordered")
    return {**r, "project_title": pr.get("title", ""), "customer": (pr.get("customers") or {}).get("company_name", ""),
            "po_no": po.get("po_no", ""), "vendor": (po.get("vendors") or {}).get("name", ""),
            "handled_by_name": creator_name(names, r.get("handled_by")) if r.get("handled_by") else "",
            "late": bool(open_ and r.get("needed_by") and r["needed_by"] < today)}


def list_requests(db, user: CurrentUser, scope: str = "mine", status: str = "", project_id: str = "") -> list[dict]:
    q = db.table(T).select(SELECT)
    if scope == "all":
        if not can_procure(user):
            raise HTTPException(403, "Only buyers see everyone's requests.")
    else:
        q = q.eq("requested_by", user.id)
    if project_id:
        q = q.eq("project_id", project_id)
    rows = q.execute().data
    if status == "open":
        rows = [r for r in rows if r["status"] in ("to_procure", "ordered")]
    elif status:
        rows = [r for r in rows if r["status"] == status]
    names = directory(db)
    out = [_shape(r, names) for r in rows]
    # Open lines first, urgent and earliest-needed first; then the rest, newest first.
    rank = {"to_procure": 0, "ordered": 1, "received": 2, "cancelled": 3}
    out.sort(key=lambda r: r.get("created_at") or "", reverse=True)
    out.sort(key=lambda r: (rank[r["status"]], not r["urgent"] if rank[r["status"]] < 2 else 0,
                            (r.get("needed_by") or "9999") if rank[r["status"]] < 2 else ""))
    return out


def _fetch(db, rid: str) -> dict:
    rows = db.table(T).select(SELECT).eq("id", rid).execute().data
    if not rows:
        raise HTTPException(404, "Request not found")
    return rows[0]


def fetch(db, rid: str) -> dict:
    return _shape(_fetch(db, rid), directory(db))


def _check_project(db, project_id: str | None) -> str | None:
    if project_id and not db.table("projects").select("id").eq("id", project_id).execute().data:
        raise HTTPException(422, "Project not found")
    return project_id or None


def create(db, body: MrIn, user: CurrentUser) -> list[dict]:
    project_id = _check_project(db, body.project_id)
    person = my_person(db, user)
    name = person["name"] if person else creator_name(directory(db), user.id)
    rows = [{"requested_by": user.id, "requester_name": name, "person_id": person["id"] if person else None,
             "project_id": project_id, "needed_by": body.needed_by.isoformat() if body.needed_by else None,
             "urgent": body.urgent, "notes": body.notes.strip(), "status": "to_procure",
             "item": line.item, "specification": line.specification.strip(), "qty": line.qty, "unit": line.unit}
            for line in body.lines]
    saved = db.table(T).insert(rows).execute().data
    names = directory(db)
    return [_shape(_fetch(db, r["id"]), names) for r in saved]


def _may_edit(r: dict, user: CurrentUser) -> None:
    if can_procure(user):
        return
    if r["requested_by"] != user.id:
        raise HTTPException(403, "This isn't your request.")
    if r["status"] != "to_procure":
        raise HTTPException(409, "It has been ordered already; ask the buyer to change it.")


def update(db, rid: str, body: MrUpdateIn, user: CurrentUser) -> dict:
    r = _fetch(db, rid)
    _may_edit(r, user)
    db.table(T).update({"item": body.item, "specification": body.specification.strip(), "qty": body.qty,
                        "unit": body.unit, "project_id": _check_project(db, body.project_id),
                        "needed_by": body.needed_by.isoformat() if body.needed_by else None, "urgent": body.urgent,
                        "notes": body.notes.strip(), "updated_at": _now()}).eq("id", rid).execute()
    return fetch(db, rid)


def delete(db, rid: str, user: CurrentUser) -> None:
    r = _fetch(db, rid)
    _may_edit(r, user)
    if r["status"] in ("ordered", "received") and user.role != "admin":
        raise HTTPException(409, "It has been ordered; cancel it instead.")
    db.table(T).delete().eq("id", rid).execute()


def set_status(db, rid: str, body: MrStatusIn, user: CurrentUser) -> dict:
    if not can_procure(user):
        raise HTTPException(403, "Only buyers change where a request stands.")
    r = _fetch(db, rid)
    note = body.note.strip()
    if body.status == "cancelled" and not note:
        raise HTTPException(422, "Say why it is cancelled, so the person who asked knows.")
    po_id = body.po_id or None
    if po_id and not db.table("purchase_orders").select("id").eq("id", po_id).execute().data:
        raise HTTPException(422, "Purchase order not found")
    if body.status == "to_procure":
        po_id = None
    elif po_id is None and body.status in ("ordered", "received"):
        po_id = r.get("po_id")  # keep the PO already linked
    db.table(T).update({"status": body.status, "status_note": note, "po_id": po_id,
                        "status_on": None if body.status == "to_procure" else today_ist().isoformat(),
                        "handled_by": None if body.status == "to_procure" else user.id,
                        "updated_at": _now()}).eq("id", rid).execute()
    return fetch(db, rid)


def summary(db, on=None) -> dict:
    """Open lines for the dashboard: how many, how many late, urgent, and by project."""
    today = (on or today_ist()).isoformat()
    rows = db.table(T).select("id, status, urgent, needed_by, project_id, projects(title)").execute().data
    open_ = [r for r in rows if r["status"] in ("to_procure", "ordered")]
    by_project: dict[str, int] = {}
    for r in open_:
        title = (r.get("projects") or {}).get("title") or "No project"
        by_project[title] = by_project.get(title, 0) + 1
    return {"to_procure": sum(r["status"] == "to_procure" for r in open_),
            "ordered": sum(r["status"] == "ordered" for r in open_),
            "late": sum(bool(r.get("needed_by") and r["needed_by"] < today) for r in open_),
            "urgent": sum(bool(r.get("urgent")) for r in open_),
            "by_project": sorted(({"name": k, "count": v} for k, v in by_project.items()),
                                 key=lambda x: (-x["count"], x["name"]))[:6]}
