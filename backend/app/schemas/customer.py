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
        v = v.strip()
        if v and v not in INDIAN_STATES and v != OUTSIDE_INDIA:
            raise ValueError("Pick the state from the list")
        return v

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
