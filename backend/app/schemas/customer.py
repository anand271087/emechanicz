from difflib import get_close_matches

from pydantic import BaseModel, field_validator

# States and union territories of India, for the customer's region.
INDIAN_STATES = (
    "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh", "Goa", "Gujarat", "Haryana",
    "Himachal Pradesh", "Jharkhand", "Karnataka", "Kerala", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya",
    "Mizoram", "Nagaland", "Odisha", "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura",
    "Uttar Pradesh", "Uttarakhand", "West Bengal",
    "Andaman and Nicobar Islands", "Chandigarh", "Dadra and Nagar Haveli and Daman and Diu", "Delhi",
    "Jammu and Kashmir", "Ladakh", "Lakshadweep", "Puducherry",
)
OUTSIDE_INDIA = "Outside India"


def clean_region(v: str) -> str:
    """An Indian state from the list, or for a place outside India the country typed in."""
    v = " ".join(v.split())
    if not v or v in INDIAN_STATES:
        return v
    if len(v) > 60:
        raise ValueError("Keep the country or region under 60 letters")
    near = get_close_matches(v.lower(), [x.lower() for x in INDIAN_STATES], n=1, cutoff=0.8)
    if near:
        name = next(x for x in INDIAN_STATES if x.lower() == near[0])
        raise ValueError(f"Pick {name} from the list of states")
    return v


class ContactIn(BaseModel):
    name: str = ""
    designation: str = ""
    phone: str = ""
    email: str = ""


class CustomerIn(BaseModel):
    company_name: str
    contact_person: str = ""
    email: str = ""
    phone: str = ""
    address: str = ""
    gst_no: str = ""
    state: str = ""
    contacts: list[ContactIn] | None = None  # None: older callers that send only the main contact

    @field_validator("company_name")
    @classmethod
    def name_required(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("Company name is required")
        return v.strip()

    @field_validator("state")
    @classmethod
    def known_state(cls, v: str) -> str:
        return clean_region(v)

    def row(self) -> dict:
        """Columns to save. With a contact list, the first person with a name is the main contact."""
        data = self.model_dump(exclude={"contacts"})
        if self.contacts is None:
            main = {"name": self.contact_person.strip(), "designation": "", "phone": self.phone.strip(),
                    "email": self.email.strip()}
            data["contacts"] = [main] if any(main.values()) else []
            return data
        people = [{k: (getattr(c, k) or "").strip() for k in ("name", "designation", "phone", "email")}
                  for c in self.contacts]
        people = [p for p in people if p["name"] or p["phone"] or p["email"]]
        data["contacts"] = people
        first = people[0] if people else {"name": "", "phone": "", "email": ""}
        data.update(contact_person=first["name"], phone=first["phone"], email=first["email"])
        return data
