"""Inventory: stock items and their movements. Stock on hand is the sum of an item's movements.

Automatic movements: goods received on a vendor PO line linked to an item (`po_receipt`, removed with the
receipt), and outward delivery challan lines linked to an item (`dc_out`, put back by `dc_return` when a
returnable challan is marked returned; rebuilt whenever the challan is saved). Manual ones: opening stock,
stock in, issue to a project, return from a project and stock-take adjustments."""
import io
import uuid
from datetime import date, datetime, timezone
from decimal import ROUND_HALF_UP, Decimal

from fastapi import HTTPException
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill

from app.deps import CurrentUser
from app.schemas.inventory import IssueRequestIn, StockItemIn, StockMoveIn
from app.services.customer_pos import safe_name
from app.services.ref_no import today_ist
from app.services.users import creator_name, directory
from app.services.vendor_import import _cell, _norm, _rows

KIND_LABELS = {"opening": "Opening stock", "in": "Stock in", "po_receipt": "PO goods received", "issue": "Issued",
               "return": "Returned to stores", "dc_out": "Sent on DC", "dc_return": "Back from DC", "adjust": "Stock-take adjustment"}
MANUAL = ("opening", "in", "issue", "return", "adjust")
OUT_KINDS = ("issue", "dc_out")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _q(v) -> Decimal:
    return Decimal(str(v or 0)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def _f(d: Decimal) -> float:
    return float(d)


def _key(s: str) -> str:
    return " ".join((s or "").lower().split())


def on_hand(db, item_ids: set[str] | None = None) -> dict[str, Decimal]:
    totals: dict[str, Decimal] = {}
    for m in db.table("stock_moves").select("item_id, qty").execute().data:
        if item_ids is None or m["item_id"] in item_ids:
            totals[m["item_id"]] = totals.get(m["item_id"], Decimal(0)) + _q(m["qty"])
    return totals


def _state(item: dict, qty: Decimal) -> str:
    if qty <= 0:
        return "out"
    if _q(item.get("min_qty")) > 0 and qty < _q(item["min_qty"]):
        return "low"
    return "ok"


def _shape_item(item: dict, qty: Decimal, last: str | None = None) -> dict:
    return {**item, "on_hand": _f(qty), "state": _state(item, qty), "last_move": last}


# ---- items ---------------------------------------------------------------------------------------

def list_items(db, search: str = "", category: str = "", state: str = "") -> list[dict]:
    items = db.table("stock_items").select("*").execute().data
    moves = db.table("stock_moves").select("item_id, qty, on_date").execute().data
    qty: dict[str, Decimal] = {}
    last: dict[str, str] = {}
    for m in moves:
        qty[m["item_id"]] = qty.get(m["item_id"], Decimal(0)) + _q(m["qty"])
        last[m["item_id"]] = max(last.get(m["item_id"], ""), m["on_date"])
    images = _images_by_item(db)
    out = []
    s = search.strip().lower()
    for it in items:
        row = {**_shape_item(it, qty.get(it["id"], Decimal(0)), last.get(it["id"])), "images": images.get(it["id"], [])}
        if s and s not in " ".join([it["code"], it["name"], it.get("part_no", ""), it.get("category", ""), it.get("location", "")]).lower():
            continue
        if category and _key(it.get("category", "")) != _key(category):
            continue
        if state == "inactive":
            if it.get("active", True):
                continue
        elif state and (not it.get("active", True) or (row["state"] not in (("low", "out") if state == "attention" else (state,)))):
            continue
        elif not state and not it.get("active", True):
            continue
        out.append(row)
    return sorted(out, key=lambda r: (_key(r.get("category", "")) == "", _key(r.get("category", "")), _key(r["name"])))


def options(db) -> list[dict]:
    """Active items for pickers (PO receipts, DC lines, material requests), with what's in stock."""
    qty = on_hand(db)
    images = _images_by_item(db)
    items = [i for i in db.table("stock_items").select("id, code, name, part_no, unit, active").execute().data if i.get("active", True)]
    return sorted(({"id": i["id"], "code": i["code"], "name": i["name"], "part_no": i.get("part_no") or "", "unit": i["unit"],
                    "on_hand": _f(qty.get(i["id"], Decimal(0))), "images": [{"id": m["id"], "name": m["name"]} for m in images.get(i["id"], [])]}
                   for i in items), key=lambda i: _key(i["name"]))


def request_stock(db, rows: list[dict]) -> dict[str, dict]:
    """The stock item behind each material request line, by request id: the item it was issued from, else the one
    whose part no or code is the line's part no, else the one with the line's name (case and spaces ignored). Only
    exact matches, so a line never shows another part's photo. Each with its stock on hand and photos."""
    if not rows:
        return {}
    items = db.table("stock_items").select("id, code, name, part_no, unit, active").execute().data
    if not items:
        return {}
    by_id = {i["id"]: i for i in items}
    by_part: dict[str, dict] = {}
    by_name: dict[str, dict] = {}
    for i in items:
        if not i.get("active", True):
            continue
        for k in (i.get("part_no"), i.get("code")):
            if k and _key(k):
                by_part.setdefault(_key(k), i)
        by_name.setdefault(_key(i["name"]), i)
    issued = {m["material_request_id"]: m["item_id"] for m in
              db.table("stock_moves").select("item_id, material_request_id").in_("material_request_id", [r["id"] for r in rows]).execute().data
              if m.get("material_request_id") and m["item_id"] in by_id}
    found = {}
    for r in rows:
        if r["id"] in issued:
            found[r["id"]] = (by_id[issued[r["id"]]], True)
            continue
        hit = (by_part.get(_key(r.get("part_no") or "")) if _key(r.get("part_no") or "") else None) or by_name.get(_key(r.get("item") or ""))
        if hit:
            found[r["id"]] = (hit, False)
    if not found:
        return {}
    ids = {i["id"] for i, _ in found.values()}
    qty = on_hand(db, ids)
    images = _images_by_item(db)
    return {rid: {"id": i["id"], "code": i["code"], "name": i["name"], "unit": i["unit"], "on_hand": _f(qty.get(i["id"], Decimal(0))),
                  "issued": was_issued, "images": [{"id": m["id"], "name": m["name"]} for m in images.get(i["id"], [])]}
            for rid, (i, was_issued) in found.items()}


def form_options(db) -> dict:
    """Open projects and active people for the issue / return form, and the categories in use."""
    projects = [{"id": p["id"], "title": p["title"], "customer": (p.get("customers") or {}).get("company_name", "")}
                for p in db.table("projects").select("id, title, status, customers(company_name)").execute().data
                if p["status"] not in ("completed", "cancelled")]
    people = [{"id": p["id"], "name": p["name"]} for p in db.table("people").select("id, name, active").execute().data
              if p.get("active", True)]
    cats = sorted({i["category"] for i in db.table("stock_items").select("category").execute().data if i.get("category")}, key=str.lower)
    return {"projects": sorted(projects, key=lambda p: p["title"].lower()), "people": sorted(people, key=lambda p: p["name"].lower()),
            "categories": cats, "today": today_ist().isoformat()}


def _fetch(db, iid: str) -> dict:
    rows = db.table("stock_items").select("*").eq("id", iid).execute().data
    if not rows:
        raise HTTPException(404, "Stock item not found")
    return rows[0]


def _move_context(db):
    projects = {p["id"]: p["title"] for p in db.table("projects").select("id, title").execute().data}
    people = {p["id"]: p["name"] for p in db.table("people").select("id, name").execute().data}
    pos = {p["id"]: p["po_no"] for p in db.table("purchase_orders").select("id, po_no").execute().data}
    dcs = {d["id"]: d["dc_no"] for d in db.table("delivery_challans").select("id, dc_no").execute().data}
    return projects, people, pos, dcs, directory(db)


def _shape_move(m: dict, ctx) -> dict:
    projects, people, pos, dcs, names = ctx
    return {**m, "qty": float(m["qty"]), "kind_label": KIND_LABELS[m["kind"]], "manual": m["kind"] in MANUAL,
            "project_title": projects.get(m.get("project_id") or "", ""), "person_name": people.get(m.get("person_id") or "", ""),
            "po_no": pos.get(m.get("po_id") or "", ""), "dc_no": dcs.get(m.get("dc_id") or "", ""),
            "by": creator_name(names, m.get("created_by")) if m.get("created_by") else ""}


def fetch_item(db, iid: str) -> dict:
    item = _fetch(db, iid)
    moves = sorted(db.table("stock_moves").select("*").eq("item_id", iid).execute().data,
                   key=lambda m: (m["on_date"], m.get("created_at") or ""))
    ctx = _move_context(db)
    balance, shaped = Decimal(0), []
    for m in moves:
        balance += _q(m["qty"])
        shaped.append({**_shape_move(m, ctx), "balance": _f(balance)})
    shaped.reverse()  # newest first
    return {**_shape_item(item, balance, moves[-1]["on_date"] if moves else None), "moves": shaped,
            "images": _images_by_item(db, iid).get(iid, [])}


def _unique(db, body: StockItemIn, exclude: str | None = None) -> None:
    for it in db.table("stock_items").select("id, code, name").execute().data:
        if it["id"] == exclude:
            continue
        if body.code and _key(it["code"]) == _key(body.code):
            raise HTTPException(409, f"Item code {body.code} is already used by {it['name']}.")
        if _key(it["name"]) == _key(body.name):
            raise HTTPException(409, f"There is already an item called {it['name']}.")


def create_item(db, body: StockItemIn) -> dict:
    _unique(db, body)
    row = db.table("stock_items").insert(body.model_dump()).execute().data[0]
    return fetch_item(db, row["id"])


def update_item(db, iid: str, body: StockItemIn) -> dict:
    _fetch(db, iid)
    _unique(db, body, exclude=iid)
    db.table("stock_items").update({**body.model_dump(), "updated_at": _now()}).eq("id", iid).execute()
    return fetch_item(db, iid)


def delete_item(db, iid: str) -> None:
    _fetch(db, iid)
    if db.table("stock_moves").select("id").eq("item_id", iid).limit(1).execute().data:
        raise HTTPException(409, "This item has stock movements. Mark it inactive instead.")
    for t in ("po_items", "dc_items"):  # on delete set null
        db.table(t).update({"stock_item_id": None}).eq("stock_item_id", iid).execute()
    imgs = db.table("stock_item_images").select("path, thumb_path").eq("item_id", iid).execute().data
    db.table("stock_item_images").delete().eq("item_id", iid).execute()
    db.table("stock_items").delete().eq("id", iid).execute()
    _remove_stored(db, [p for i in imgs for p in (i["path"], i["thumb_path"])])


# ---- photos ----------------------------------------------------------------------------------------

IMG_BUCKET = "stock-item-images"
MAX_IMAGE_BYTES = 10 * 1024 * 1024
THUMB_PX = 480  # long side of the list thumbnail (shown at 40 px, and up to 240 px on hover)
IMAGE_TYPES = {"JPEG": "image/jpeg", "PNG": "image/png", "WEBP": "image/webp", "GIF": "image/gif", "BMP": "image/bmp"}


def _images_by_item(db, iid: str | None = None) -> dict[str, list[dict]]:
    q = db.table("stock_item_images").select("id, item_id, name, size, uploaded_by, created_at")
    rows = (q.eq("item_id", iid) if iid else q).execute().data
    out: dict[str, list[dict]] = {}
    for r in sorted(rows, key=lambda r: (r.get("created_at") or "", r["id"])):
        out.setdefault(r["item_id"], []).append({k: r.get(k) for k in ("id", "name", "size", "uploaded_by", "created_at")})
    return out


def _remove_stored(db, paths: list[str]) -> None:
    if paths:
        try:
            db.storage.from_(IMG_BUCKET).remove(paths)
        except Exception:  # the record is gone; a leftover file in the private bucket harms nothing
            pass


def _thumbnail(name: str, content: bytes) -> tuple[str, bytes]:
    """The photo's type (read from the bytes, not the name) and a small JPEG of it; 422 if it isn't a picture."""
    from PIL import Image, ImageOps, UnidentifiedImageError
    try:
        img = Image.open(io.BytesIO(content))
        kind = IMAGE_TYPES.get(img.format or "")
        if not kind:
            raise UnidentifiedImageError
        img = ImageOps.exif_transpose(img)  # phone photos come rotated by a tag
        img.thumbnail((THUMB_PX, THUMB_PX))
        if img.mode not in ("RGB", "L"):
            back = Image.new("RGB", img.size, "white")
            back.paste(img.convert("RGBA"), mask=img.convert("RGBA").getchannel("A"))
            img = back
        buf = io.BytesIO()
        img.convert("RGB").save(buf, "JPEG", quality=82)
    except (UnidentifiedImageError, OSError, ValueError):
        raise HTTPException(422, f"{name} isn't a picture we can read. Use a JPG, PNG, WebP or GIF photo.")
    return kind, buf.getvalue()


def add_image(db, iid: str, name: str, content: bytes, user: CurrentUser) -> None:
    _fetch(db, iid)
    if not content:
        raise HTTPException(400, f"{name or 'The photo'} is empty.")
    if len(content) > MAX_IMAGE_BYTES:
        raise HTTPException(413, f"{name} is larger than 10 MB.")
    kind, thumb = _thumbnail(name, content)
    clean = safe_name(name)
    key = uuid.uuid4().hex
    path, thumb_path = f"{iid}/{key}-{clean}", f"{iid}/{key}-thumb.jpg"
    store = db.storage.from_(IMG_BUCKET)
    store.upload(path, content, {"content-type": kind, "upsert": "false"})
    try:
        store.upload(thumb_path, thumb, {"content-type": "image/jpeg", "upsert": "false"})
        db.table("stock_item_images").insert({"item_id": iid, "name": clean, "path": path, "thumb_path": thumb_path,
                                              "size": len(content), "content_type": kind, "uploaded_by": user.id,
                                              "created_at": _now()}).execute()
    except Exception:
        _remove_stored(db, [path, thumb_path])
        raise


def _image(db, iid: str, img_id: str) -> dict:
    rows = db.table("stock_item_images").select("*").eq("id", img_id).eq("item_id", iid).execute().data
    if not rows:
        raise HTTPException(404, "Photo not found")
    return rows[0]


def read_image(db, iid: str, img_id: str, thumb: bool = False) -> tuple[dict, bytes]:
    r = _image(db, iid, img_id)
    content = db.storage.from_(IMG_BUCKET).download(r["thumb_path"] if thumb else r["path"])
    return ({**r, "content_type": "image/jpeg"} if thumb else r), content


def delete_image(db, iid: str, img_id: str, user: CurrentUser) -> dict:
    r = _image(db, iid, img_id)
    if not (user.role == "admin" or r.get("uploaded_by") == user.id):
        raise HTTPException(403, "Only whoever added the photo (or an admin) can delete it.")
    db.table("stock_item_images").delete().eq("id", img_id).execute()
    _remove_stored(db, [r["path"], r["thumb_path"]])
    return fetch_item(db, iid)


# ---- manual movements ------------------------------------------------------------------------------

def _check_refs(db, project_id: str | None, person_id: str | None) -> None:
    if project_id and not db.table("projects").select("id").eq("id", project_id).execute().data:
        raise HTTPException(422, "Project not found")
    if person_id and not db.table("people").select("id").eq("id", person_id).execute().data:
        raise HTTPException(422, "Person not found")


def add_move(db, body: StockMoveIn, user: CurrentUser) -> dict:
    item = _fetch(db, body.item_id)
    _check_refs(db, body.project_id, body.person_id)
    if body.on_date > today_ist():
        raise HTTPException(422, "The date is in the future.")
    have = on_hand(db, {item["id"]}).get(item["id"], Decimal(0))
    qty = _q(body.qty)
    if body.kind == "adjust":
        qty = qty - have
        if qty == 0:
            raise HTTPException(422, f"The count matches the stock already ({_f(have):g} {item['unit']}).")
    else:
        if qty <= 0:
            raise HTTPException(422, "Give a quantity more than 0.")
        if body.kind == "issue":
            if qty > have:
                raise HTTPException(422, f"Only {_f(have):g} {item['unit']} of {item['name']} in stock.")
            qty = -qty
    if body.kind == "issue" and not body.project_id and not body.note.strip():
        raise HTTPException(422, "Say which project it's for, or add a note saying what it was used for.")
    db.table("stock_moves").insert({"item_id": item["id"], "on_date": body.on_date.isoformat(), "kind": body.kind,
                                    "qty": _f(qty), "project_id": body.project_id or None, "person_id": body.person_id or None,
                                    "note": body.note.strip(), "created_by": user.id}).execute()
    return fetch_item(db, item["id"])


def delete_move(db, mid: str, user: CurrentUser) -> dict:
    rows = db.table("stock_moves").select("*").eq("id", mid).execute().data
    if not rows:
        raise HTTPException(404, "Movement not found")
    m = rows[0]
    if m["kind"] not in MANUAL:
        raise HTTPException(409, "This one comes from a PO receipt or a delivery challan; change it there.")
    if user.role != "admin" and m.get("created_by") != user.id:
        raise HTTPException(403, "Only the person who entered it, or an admin, can delete it.")
    if m.get("material_request_id"):
        db.table("material_requests").update({"status": "to_procure", "status_note": "", "status_on": None,
                                              "handled_by": None, "updated_at": _now()}).eq("id", m["material_request_id"]).execute()
    db.table("stock_moves").delete().eq("id", mid).execute()
    return fetch_item(db, m["item_id"])


def issue_request(db, rid: str, body: IssueRequestIn, user: CurrentUser) -> dict:
    rows = db.table("material_requests").select("*").eq("id", rid).execute().data
    if not rows:
        raise HTTPException(404, "Request not found")
    req = rows[0]
    if req["status"] not in ("to_procure", "ordered"):
        raise HTTPException(409, "This request is closed already.")
    item = _fetch(db, body.item_id)
    have = on_hand(db, {item["id"]}).get(item["id"], Decimal(0))
    if _q(body.qty) > have:
        raise HTTPException(422, f"Only {_f(have):g} {item['unit']} of {item['name']} in stock.")
    on = (body.on_date or today_ist()).isoformat()
    db.table("stock_moves").insert({"item_id": item["id"], "on_date": on, "kind": "issue", "qty": -_f(_q(body.qty)),
                                    "project_id": req.get("project_id"), "person_id": req.get("person_id"),
                                    "material_request_id": rid, "note": f"For request: {req['item']}",
                                    "created_by": user.id}).execute()
    db.table("material_requests").update({"status": "received", "status_note": f"Issued from stock ({item['name']})",
                                          "status_on": on, "handled_by": user.id, "updated_at": _now()}).eq("id", rid).execute()
    return fetch_item(db, item["id"])


# ---- automatic movements ------------------------------------------------------------------------------

def check_items(db, ids) -> None:
    """422 unless every given stock item id exists (call before saving anything)."""
    wanted = {i for i in ids if i}
    if wanted - {i["id"] for i in db.table("stock_items").select("id").execute().data}:
        raise HTTPException(422, "Stock item not found")


def link_po_receipts(db, po: dict, receipts: list[dict], links: dict[str, str | None], user_id: str) -> None:
    """After goods are received on a PO: remember each line's stock item and add the quantities to stock.
    `links` maps PO line id -> stock item picked in the receipt (None/absent: keep the line's own link).
    Check the ids with check_items first."""
    items = {it["id"]: it for it in po["items"]}
    for line_id, sid in links.items():
        if sid and items.get(line_id, {}).get("stock_item_id") != sid:
            db.table("po_items").update({"stock_item_id": sid}).eq("id", line_id).execute()
            items[line_id] = {**items[line_id], "stock_item_id": sid}
    moves = [{"item_id": items[r["item_id"]]["stock_item_id"], "on_date": r["received_on"], "kind": "po_receipt",
              "qty": float(r["qty"]), "po_id": po["id"], "po_receipt_id": r["id"], "note": f"PO {po['po_no']}",
              "created_by": user_id}
             for r in receipts if items.get(r["item_id"], {}).get("stock_item_id")]
    if moves:
        db.table("stock_moves").insert(moves).execute()


def sync_dc(db, dc_id: str) -> None:
    """Rebuild a delivery challan's stock movements from its lines: outward lines linked to an item go out
    on the DC date, and come back on the return date once a returnable challan is marked returned."""
    db.table("stock_moves").delete().eq("dc_id", dc_id).execute()
    dc = db.table("delivery_challans").select("*, dc_items(*)").eq("id", dc_id).execute().data
    if not dc or dc[0]["direction"] != "outward":
        return
    dc = dc[0]
    known = {i["id"] for i in db.table("stock_items").select("id").execute().data}
    moves = []
    for it in dc.get("dc_items") or []:
        sid = it.get("stock_item_id")
        if not sid or sid not in known:
            continue
        moves.append({"item_id": sid, "on_date": dc["dc_date"], "kind": "dc_out", "qty": -float(it["qty"]),
                      "dc_id": dc_id, "note": f"DC {dc['dc_no']}", "created_by": dc.get("created_by")})
        if dc["dc_type"] == "returnable" and dc.get("returned_on"):
            moves.append({"item_id": sid, "on_date": dc["returned_on"], "kind": "dc_return", "qty": float(it["qty"]),
                          "dc_id": dc_id, "note": f"DC {dc['dc_no']} returned", "created_by": dc.get("created_by")})
    if moves:
        db.table("stock_moves").insert(moves).execute()


# ---- per project and dashboard ------------------------------------------------------------------------

def project_materials(db, pid: str) -> dict:
    """Material issued to a project (net of returns) per item, each movement, and its material requests."""
    moves = [m for m in db.table("stock_moves").select("*").eq("project_id", pid).execute().data
             if m["kind"] in ("issue", "return")]
    items = {i["id"]: i for i in db.table("stock_items").select("id, code, name, unit").execute().data}
    per: dict[str, Decimal] = {}
    for m in moves:
        per[m["item_id"]] = per.get(m["item_id"], Decimal(0)) - _q(m["qty"])
    ctx = _move_context(db)
    requests = db.table("material_requests").select("id, item, qty, unit, status, requester_name, needed_by, created_at") \
        .eq("project_id", pid).execute().data
    return {"issued": sorted(({"item_id": k, "code": items.get(k, {}).get("code", ""), "name": items.get(k, {}).get("name", ""),
                               "unit": items.get(k, {}).get("unit", ""), "qty": _f(v)} for k, v in per.items() if v != 0),
                             key=lambda r: _key(r["name"])),
            "moves": sorted((_shape_move(m, ctx) | {"item_name": items.get(m["item_id"], {}).get("name", "")} for m in moves),
                            key=lambda m: m["on_date"], reverse=True),
            "requests": sorted(requests, key=lambda r: r.get("created_at") or "", reverse=True)}


def summary(db, start: str, end: str) -> dict:
    items = [i for i in db.table("stock_items").select("*").execute().data if i.get("active", True)]
    moves = db.table("stock_moves").select("item_id, qty, kind, on_date, project_id").execute().data
    qty: dict[str, Decimal] = {}
    for m in moves:
        qty[m["item_id"]] = qty.get(m["item_id"], Decimal(0)) + _q(m["qty"])
    rows = [_shape_item(i, qty.get(i["id"], Decimal(0))) for i in items]
    attention = sorted((r for r in rows if r["state"] in ("low", "out")),
                       key=lambda r: (r["state"] != "out", r["on_hand"] - float(r.get("min_qty") or 0)))
    period = [m for m in moves if start <= m["on_date"] <= end]
    projects = {p["id"]: p["title"] for p in db.table("projects").select("id, title").execute().data}
    by_project: dict[str, int] = {}
    for m in period:
        if m["kind"] == "issue":
            title = projects.get(m.get("project_id") or "", "No project")
            by_project[title] = by_project.get(title, 0) + 1
    return {"items": len(rows), "low": sum(r["state"] == "low" for r in rows), "out": sum(r["state"] == "out" for r in rows),
            "attention": [{"id": r["id"], "code": r["code"], "name": r["name"], "unit": r["unit"], "on_hand": r["on_hand"],
                           "min_qty": float(r.get("min_qty") or 0), "state": r["state"]} for r in attention[:6]],
            "moves_in": sum(float(m["qty"]) > 0 for m in period), "moves_out": sum(float(m["qty"]) < 0 for m in period),
            "issues_by_project": sorted(({"name": k, "count": v} for k, v in by_project.items()), key=lambda x: (-x["count"], x["name"]))[:6]}


# ---- Excel -----------------------------------------------------------------------------------------

COLUMNS = [("Item code", "code"), ("Item name", "name"), ("Part no", "part_no"), ("Unit", "unit"), ("Category", "category"),
           ("Location", "location"), ("Minimum qty", "min_qty"), ("Stock", "stock"), ("Notes", "notes")]
FIELDS = {"code": ["itemcode", "code", "id", "itemid", "itemno", "sku"],
          "part_no": ["partno", "partnumber", "partnumbermake", "partnomake", "mfrpartno", "mpn", "make"],
          "name": ["itemname", "name", "item", "description", "material", "itemdescription"],
          "unit": ["unit", "uom", "units"], "category": ["category", "group", "type"],
          "location": ["location", "rack", "racknumber", "rackno", "bin", "binno", "store", "place"],
          "min_qty": ["minimumqty", "minqty", "minimum", "reorderlevel", "minlevel", "reorderqty", "minstock"],
          "stock": ["stock", "openingstock", "qty", "quantity", "onhand", "instock", "closingstock", "balance"],
          "notes": ["notes", "remarks", "note"]}


def _book(rows: list[list]) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "Stock items"
    ws.append([h for h, _ in COLUMNS])
    for c in ws[1]:
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = PatternFill("solid", fgColor="1F3A5F")
    for r in rows:
        ws.append(r)
    for col, w in zip("ABCDEFGHI", [14, 40, 22, 8, 18, 16, 12, 10, 30]):
        ws.column_dimensions[col].width = w
    ws.freeze_panes = "A2"
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def template_xlsx() -> bytes:
    return _book([["FAS-M6-20", "M6x20 SS hex bolt", "912-M6x20 / Unbrako", "Nos", "Fasteners", "Rack A1", 100, 250, ""]])


def export_xlsx(db, search: str = "", category: str = "", state: str = "") -> bytes:
    """The items the list shows for the same filters (all active items when none), in the template's columns."""
    rows = [[i["code"], i["name"], i.get("part_no", ""), i["unit"], i.get("category", ""), i.get("location", ""), float(i.get("min_qty") or 0),
             i["on_hand"], i.get("notes", "")] for i in list_items(db, search, category, state)]
    return _book(rows)


def _num(v) -> float | None:
    s = _cell(v).replace(",", "")
    if not s:
        return None
    try:
        return float(s)
    except ValueError:
        return None


def read_file(content: bytes, filename: str) -> list[dict]:
    rows = _rows(content, filename)
    header = None
    for i, row in enumerate(rows[:20]):
        cols: dict[str, int] = {}
        for j, cell in enumerate(row):
            key = _norm(cell)
            for field, words in FIELDS.items():
                if key in words and field not in cols:
                    cols[field] = j
                    break
        if "name" in cols:
            header = (i, cols)
            break
    if header is None:
        raise HTTPException(400, 'No "Item name" column found. Use the template, or add a header row with Item name.')
    i, cols = header
    get = lambda r, f: r[cols[f]] if f in cols and cols[f] < len(r) else None
    out, seen = [], set()
    for n, r in enumerate(rows[i + 1:], start=i + 2):
        name = " ".join(_cell(get(r, "name")).split())
        if not name:
            continue
        code = _cell(get(r, "code")) if "code" in cols else ""
        if _key(name) in seen and code:
            name = f"{name} ({code})"[:200]  # the same name kept under two codes (e.g. two racks) stays two items
        if _key(name) in seen:
            continue
        seen.add(_key(name))
        item = {"row": n, "name": name, "problems": []}
        for f in ("code", "part_no", "unit", "category", "location", "notes"):
            if f in cols:
                item[f] = _cell(get(r, f))
        for f in ("min_qty", "stock"):
            if f in cols and _cell(get(r, f)):
                val = _num(get(r, f))
                if val is None or (f == "min_qty" and val < 0):
                    item["problems"].append(f"{'Minimum qty' if f == 'min_qty' else 'Stock'} isn't a number")
                else:
                    item[f] = val
        out.append(item)
    if not out:
        raise HTTPException(400, "No items found under the header row.")
    return out


def import_items(db, rows: list[dict], set_stock: bool, user: CurrentUser) -> dict:
    """Add new items (with the Stock column as opening stock) and fill in details of saved ones, matched by code,
    then by name. set_stock=True also adjusts saved items to the Stock column (a stock-take)."""
    saved = db.table("stock_items").select("*").execute().data
    by_code = {_key(s["code"]): s for s in saved if s["code"]}
    by_name = {_key(s["name"]): s for s in saved}
    have = on_hand(db)
    today = today_ist().isoformat()
    updated, adjusted, skipped = 0, 0, []
    new_items: list[dict] = []
    openings: list[dict] = []
    for r in rows:
        if r.get("problems"):
            skipped.append(f"Row {r['row']}: {'; '.join(r['problems'])}")
            continue
        hit = (by_code.get(_key(r.get("code", ""))) if r.get("code") else None) or by_name.get(_key(r["name"]))
        fields = {f: r[f] for f in ("code", "part_no", "unit", "category", "location", "notes", "min_qty") if f in r and r[f] not in ("", None)}
        if hit is None:
            body = StockItemIn(name=r["name"], **fields)
            if body.code and _key(body.code) in by_code:
                skipped.append(f"Row {r['row']}: Item code {body.code} is already used by {by_code[_key(body.code)]['name']}.")
                continue
            row = {**body.model_dump(), "id": str(uuid.uuid4())}
            by_name[_key(row["name"])] = row
            if row["code"]:
                by_code[_key(row["code"])] = row
            new_items.append(row)
            if r.get("stock"):
                openings.append({"item_id": row["id"], "on_date": today, "kind": "opening", "qty": r["stock"],
                                 "note": "From Excel upload", "created_by": user.id})
            continue
        change = {f: v for f, v in fields.items() if f != "code" or not hit["code"]}
        if any(str(hit.get(f)) != str(v) for f, v in change.items()):
            if "code" in change and _key(change["code"]) in by_code and by_code[_key(change["code"])]["id"] != hit["id"]:
                change.pop("code")
            db.table("stock_items").update({**change, "updated_at": _now()}).eq("id", hit["id"]).execute()
            updated += 1
        if set_stock and r.get("stock") is not None:
            diff = _q(r["stock"]) - have.get(hit["id"], Decimal(0))
            if diff != 0:
                db.table("stock_moves").insert({"item_id": hit["id"], "on_date": today, "kind": "adjust", "qty": _f(diff),
                                                "note": "Stock-take from Excel upload", "created_by": user.id}).execute()
                adjusted += 1
    # New items and their opening stock go in as batches: a long stock list is a handful of requests, not hundreds.
    for i in range(0, len(new_items), 200):
        db.table("stock_items").insert(new_items[i:i + 200]).execute()
    for i in range(0, len(openings), 500):
        db.table("stock_moves").insert(openings[i:i + 500]).execute()
    return {"added": len(new_items), "updated": updated, "adjusted": adjusted, "skipped": skipped}
