"""Cost sheets on quotations, their totals, pushing the selling price to a quote line, and saved templates."""
from datetime import datetime, timezone
from decimal import ROUND_HALF_UP, Decimal

from fastapi import HTTPException

from app.schemas.pricing import PricingSheet, TemplateIn
from app.services.amount_words import amount_in_words
from app.services.quotes import fetch_quote

PAISA = Decimal("0.01")


def _d(value) -> Decimal:
    return Decimal(str(value or 0))


def _round(value: Decimal) -> Decimal:
    return value.quantize(PAISA, rounding=ROUND_HALF_UP)


def clean(sheet: PricingSheet) -> PricingSheet:
    """Drop blank rows and blank extras, trim text."""
    rows = [r.model_copy(update={k: v.strip() for k, v in r.model_dump().items() if isinstance(v, str) and k != "kind"})
            for r in sheet.rows if not r.blank]
    extras = [e.model_copy(update={"label": e.label.strip()}) for e in sheet.extras
              if e.label.strip() or e.amount is not None]
    return sheet.model_copy(update={"rows": rows, "extras": extras})


def summary(sheet: PricingSheet, currency: str = "INR") -> dict:
    """Totals for one fixture, rounded half-up to paise; the selling price is also given in the quote's currency."""
    material = sum((_round(_d(r.qty) * _d(r.unit_price)) for r in sheet.rows if r.kind == "part"), Decimal(0))
    extras = sum((_round(_d(e.amount)) for e in sheet.extras), Decimal(0))
    cost = material + extras
    margin = _round(cost * _d(sheet.margin_percent) / 100)
    selling = cost + margin
    in_currency = selling
    if currency == "USD":
        in_currency = _round(selling / _d(sheet.usd_rate)) if sheet.usd_rate else None
    return {
        "material_total": float(material), "extras_total": float(extras), "cost_per_unit": float(cost),
        "margin_amount": float(margin), "selling_price": float(selling),
        "total_for_qty": float(_round(selling * _d(sheet.header.qty))),
        "currency": currency, "selling_price_in_currency": None if in_currency is None else float(in_currency),
    }


def row_total(row) -> float | None:
    if row.kind != "part" or row.qty is None or row.unit_price is None:
        return None
    return float(_round(_d(row.qty) * _d(row.unit_price)))


def _out(sheet: PricingSheet, quote: dict, saved: dict | None) -> dict:
    return {"sheet": sheet.model_dump(), "summary": summary(sheet, quote.get("currency") or "INR"),
            "saved": saved is not None, "updated_at": (saved or {}).get("updated_at")}


def get_pricing(db, qid: str) -> dict:
    quote = fetch_quote(db, qid)
    rows = db.table("quote_pricing").select("*").eq("quote_id", qid).execute().data
    sheet = PricingSheet(**rows[0]["sheet"]) if rows else default_sheet(quote)
    return _out(sheet, quote, rows[0] if rows else None)


def default_sheet(quote: dict) -> PricingSheet:
    """A new sheet: project name from the quote, priced against its first priced line."""
    first = next((i["sl_no"] for i in quote.get("quote_items", []) if i.get("qty") is not None), None)
    title = ((quote.get("details") or {}).get("project_title") or "").strip()
    return PricingSheet(header={"project_name": title}, target_sl_no=first)


def save_pricing(db, qid: str, sheet: PricingSheet, user_id: str, apply_price: bool) -> dict:
    quote = fetch_quote(db, qid)
    sheet = clean(sheet)
    if sheet.target_sl_no is not None and not any(i["sl_no"] == sheet.target_sl_no for i in quote["quote_items"]):
        raise HTTPException(422, f"The quotation has no line {sheet.target_sl_no}")
    if apply_price:
        _apply_price(db, quote, sheet)
    now = datetime.now(timezone.utc).isoformat()
    db.table("quote_pricing").upsert({"quote_id": qid, "sheet": sheet.model_dump(), "updated_at": now,
                                      "updated_by": user_id}, on_conflict="quote_id").execute()
    out = get_pricing(db, qid)
    out["quote_subtotal"] = fetch_quote(db, qid)["subtotal"]
    return out


def _apply_price(db, quote: dict, sheet: PricingSheet) -> None:
    """Set the target line's unit price to the selling price and recompute the quotation's totals."""
    if sheet.target_sl_no is None:
        raise HTTPException(422, "Pick the quotation line that gets this price")
    currency = quote.get("currency") or "INR"
    price = summary(sheet, currency)["selling_price_in_currency"]
    if price is None:
        raise HTTPException(422, "Enter the rupees-per-dollar rate to price this USD quotation")
    items = quote["quote_items"]
    line = next(i for i in items if i["sl_no"] == sheet.target_sl_no)
    if line.get("qty") is None:
        raise HTTPException(422, f"Line {line['sl_no']} has no qty or price. Pick a priced line.")
    total = _round(_d(line["qty"]) * _d(price))
    db.table("quote_items").update({"unit_price": price, "total": float(total)}).eq("id", line["id"]).execute()
    subtotal = sum((_d(i["total"]) for i in items if i["id"] != line["id"] and i.get("total") is not None), total)
    db.table("quotes").update({"subtotal": float(subtotal), "amount_in_words": amount_in_words(subtotal, currency),
                               "updated_at": datetime.now(timezone.utc).isoformat()}).eq("id", quote["id"]).execute()


def copy_pricing(db, src_qid: str, dst_qid: str, user_id: str) -> None:
    """Give a duplicated quotation the same cost sheet."""
    rows = db.table("quote_pricing").select("sheet").eq("quote_id", src_qid).execute().data
    if rows:
        db.table("quote_pricing").insert({"quote_id": dst_qid, "sheet": rows[0]["sheet"],
                                          "updated_by": user_id}).execute()


# ---- saved templates -------------------------------------------------------------------------

def _key(name: str) -> str:
    return " ".join(name.lower().split())


def _template_out(row: dict, with_sheet: bool = False) -> dict:
    sheet = PricingSheet(**row["sheet"])
    out = {"id": row["id"], "name": row["name"], "updated_at": row.get("updated_at"),
           "parts": sum(1 for r in sheet.rows if r.kind == "part"),
           "material_total": summary(sheet)["material_total"],
           "fixture_type": sheet.header.fixture_type}
    if with_sheet:
        out["sheet"] = sheet.model_dump()
    return out


def list_templates(db) -> list[dict]:
    rows = db.table("pricing_templates").select("*").order("name").execute().data
    return [_template_out(r) for r in rows]


def get_template(db, tid: str) -> dict:
    rows = db.table("pricing_templates").select("*").eq("id", tid).execute().data
    if not rows:
        raise HTTPException(404, "Template not found")
    return _template_out(rows[0], with_sheet=True)


def save_template(db, body: TemplateIn, user_id: str) -> dict:
    """Save a cost sheet under a name. Which quote line it priced is not kept."""
    sheet = clean(body.sheet).model_copy(update={"target_sl_no": None}).model_dump()
    key = _key(body.name)
    now = datetime.now(timezone.utc).isoformat()
    existing = db.table("pricing_templates").select("id").eq("name_key", key).execute().data
    if existing:
        if not body.replace:
            raise HTTPException(409, detail={"message": f'A template called "{body.name}" already exists',
                                             "id": existing[0]["id"]})
        db.table("pricing_templates").update({"name": body.name, "sheet": sheet, "updated_at": now}
                                             ).eq("id", existing[0]["id"]).execute()
        return get_template(db, existing[0]["id"])
    row = db.table("pricing_templates").insert({"name": body.name, "name_key": key, "sheet": sheet,
                                                "created_by": user_id, "updated_at": now}).execute().data[0]
    return get_template(db, row["id"])


def delete_template(db, tid: str) -> None:
    get_template(db, tid)
    db.table("pricing_templates").delete().eq("id", tid).execute()
