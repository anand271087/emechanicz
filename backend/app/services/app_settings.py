from fastapi import HTTPException


def get_setting(db, key: str):
    rows = db.table("app_settings").select("value").eq("key", key).execute().data
    if not rows:
        raise HTTPException(500, f"Setting '{key}' missing — run the database migration")
    return rows[0]["value"]


def set_setting(db, key: str, value) -> None:
    db.table("app_settings").update({"value": value}).eq("key", key).execute()


def document_company(db) -> dict:
    """Company details for quotation documents, with the Detailed format's cover address."""
    company = dict(get_setting(db, "company"))
    rows = db.table("app_settings").select("value").eq("key", "detailed_defaults").execute().data
    company["detailed_cover_address"] = (rows[0]["value"] if rows else {}).get("cover_address", "")
    return company
