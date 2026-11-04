from pathlib import Path

from jinja2 import Environment, FileSystemLoader, select_autoescape
from markupsafe import Markup, escape

from app.services.formatting import ORDINAL_RE, format_date, inr, money, qty
from app.services.quote_layout import table_rows

APP_DIR = Path(__file__).resolve().parent.parent
STATIC_DIR = APP_DIR / "static"

_env = Environment(loader=FileSystemLoader(APP_DIR / "templates"),
                   autoescape=select_autoescape(["html"]))
_env.filters.update(inr=inr, money=money, qty=qty, date=format_date)


def _ordinals(text) -> Markup:
    """Escape, then superscript ordinals: '1st Floor' -> '1<sup>st</sup> Floor'."""
    return Markup(ORDINAL_RE.sub(r"\1<sup>\2</sup>", str(escape(text or ""))))


def _lines(text) -> Markup:
    """Escape, then keep the user's line breaks."""
    return Markup(str(escape(text or "")).replace("\n", "<br>"))


_env.filters.update(ordinals=_ordinals, lines=_lines)


def fill_placeholders(value, quote: dict):
    """Replace {customer}, {project} and {currency} in text, lists and nested dicts."""
    if isinstance(value, str):
        details = quote.get("details") or {}
        return (value.replace("{customer}", (quote.get("customers") or {}).get("company_name", ""))
                .replace("{project}", details.get("project_title", ""))
                .replace("{currency}", quote.get("currency") or "INR"))
    if isinstance(value, list):
        return [fill_placeholders(v, quote) for v in value]
    if isinstance(value, dict):
        return {k: fill_placeholders(v, quote) for k, v in value.items()}
    return value


PART_COLUMNS = (("ets_part_no", "ETS Part No"), ("material_part_no", "Material Part No"), ("category", "Category"))


def part_columns(items: list[dict]) -> list[tuple[str, str]]:
    """Optional price-table columns, only those that at least one line fills in."""
    return [(k, label) for k, label in PART_COLUMNS if any((i.get(k) or "").strip() for i in items)]


def render_quote_html(quote: dict, company: dict, static_url: str | None = None) -> str:
    """HTML of the quote document in its format; static_url defaults to local files (for PDF)."""
    detailed = quote.get("format") == "detailed"
    return _env.get_template("quote_detailed.html" if detailed else "quote.html").render(
        q=quote, c=company, rows=table_rows(quote.get("quote_items", [])),
        customer=quote.get("customers") or {}, cur=quote.get("currency") or "INR",
        part_cols=part_columns(quote.get("quote_items", [])),
        terms=fill_placeholders(quote.get("terms") or [], quote),
        d=fill_placeholders(quote.get("details") or {}, quote),
        static=static_url or STATIC_DIR.as_uri(),
    )


def quote_pdf(quote: dict, company: dict) -> bytes:
    from weasyprint import HTML

    return HTML(string=render_quote_html(quote, company)).write_pdf()
