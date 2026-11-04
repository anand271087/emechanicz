"""Reusable parts list fed by BOM rows, and part / category suggestions."""
import logging
from datetime import datetime, timezone

log = logging.getLogger("emechanicz")


def part_key(ets_part_no: str) -> str:
    return " ".join((ets_part_no or "").lower().split())


def record(db, rows: list[dict]) -> None:
    """Remember BOM rows that have an ETS part number; the latest details win. Never raises."""
    now = datetime.now(timezone.utc).isoformat()
    try:
        for r in rows:
            key = part_key(r.get("ets_part_no", ""))
            if not key:
                continue
            part = {"ets_part_no": r["ets_part_no"].strip(), "part_key": key, "last_used_at": now}
            for field in ("description", "material_part_no", "category"):
                if (r.get(field) or "").strip():
                    part[field] = r[field].strip()
            if r.get("unit_price") is not None:
                part["unit_price"] = r["unit_price"]
            existing = db.table("parts").select("id").eq("part_key", key).execute().data
            if existing:  # keep the part number as first written; details and price update
                part.pop("ets_part_no")
                db.table("parts").update(part).eq("id", existing[0]["id"]).execute()
            else:
                db.table("parts").insert(part).execute()
    except Exception:
        log.exception("Could not update the parts list")


def suggest(db, q: str, limit: int = 5) -> list[dict]:
    """Parts whose ETS part number or description contains q; part numbers starting with q first."""
    needle = " ".join(q.lower().split())
    rows = db.table("parts").select("*").order("last_used_at", desc=True).limit(500).execute().data
    if needle:
        rows = [r for r in rows if needle in r["part_key"] or needle in (r.get("description") or "").lower()]
        rows.sort(key=lambda r: not r["part_key"].startswith(needle))
    return rows[:limit]


def categories(db) -> list[str]:
    """Distinct categories already used on parts, BOM rows and price lines (case-insensitive)."""
    seen: dict[str, str] = {}
    for table in ("parts", "quote_bom", "quote_items"):
        for r in db.table(table).select("category").execute().data:
            c = (r.get("category") or "").strip()
            if c:
                seen.setdefault(c.lower(), c)
    return sorted(seen.values(), key=str.lower)
