"""Find a company's address on the web (OpenStreetMap's free Nominatim search; no key, light use only).

Only the search words go out: no user or company details beyond what is typed. Nominatim asks for a
named client and at most one request a second, which a person clicking "Find" stays well under.
"""
import httpx
from fastapi import HTTPException

from app.schemas.customer import INDIAN_STATES

URL = "https://nominatim.openstreetmap.org/search"
HEADERS = {"User-Agent": "ETS-Hub-CRM/1.0 (address lookup)"}
ALIASES = {"orissa": "Odisha", "pondicherry": "Puducherry", "national capital territory of delhi": "Delhi",
           "nct of delhi": "Delhi", "uttaranchal": "Uttarakhand"}


def _state(name: str) -> str:
    key = (name or "").strip().lower()
    return next((s for s in INDIAN_STATES if s.lower() == key), ALIASES.get(key, name or ""))


def shape(hit: dict) -> dict:
    a = hit.get("address") or {}
    india = a.get("country_code") == "in"
    name = hit.get("name") or ""
    road = " ".join(x for x in [a.get("house_number"), a.get("road")] if x)
    area = a.get("suburb") or a.get("neighbourhood") or a.get("quarter") or a.get("industrial") or ""
    city = a.get("city") or a.get("town") or a.get("village") or a.get("county") or ""
    region = _state(a.get("state", "")) if india else a.get("country", "")
    line = ", ".join(x for x in [road, area, city] if x)
    pin = a.get("postcode", "")
    address = "\n".join(x for x in [line, f"{city} {pin}".strip() if pin and city and city not in line else pin] if x)
    return {"name": name, "label": hit.get("display_name", ""), "address": address or hit.get("display_name", ""),
            "region": region, "india": india}


def lookup(q: str, client: httpx.Client | None = None) -> list[dict]:
    q = " ".join(q.split())
    if len(q) < 3:
        raise HTTPException(422, "Type at least 3 letters of the company name or address.")
    params = {"q": q, "format": "jsonv2", "addressdetails": 1, "limit": 6}
    own = client is None
    client = client or httpx.Client(timeout=8, headers=HEADERS)
    try:
        hits = client.get(URL, params={**params, "countrycodes": "in"}).json()  # India first
        if not hits:
            hits = client.get(URL, params=params).json()
    except (httpx.HTTPError, ValueError):
        raise HTTPException(502, "Could not reach the address search. Check the internet connection and try again.")
    finally:
        if own:
            client.close()
    return [shape(h) for h in hits if isinstance(h, dict)]
