"""Read the sections of a Detailed (proposal) quotation from its text lines."""
import re

# Headings and labels tolerate PDF exports that print "ti"/"tt" as one stray character ("Introduc<on", "Kind AGn").
SECTION = re.compile(r"^\d+\s*\.\s*(?P<key>Introduc|Overview|Price Details|List of Deliverables|Payment terms and)", re.I)
SECTION_KEYS = {"introduc": "introduction", "overview": "overview", "price details": "price",
                "list of deliverables": "list", "payment terms and": "payment"}
KIND_ATTN = re.compile(r"^Kind\s*A\S{0,3}n\b", re.I)
GARBLED = re.compile(r"[A-Za-z]<[a-z]|[a-z]'(?:on|ons|ve|ves|cs?)\b|\b\w*[a-z][OGQE]e\b")
NUMBERED = re.compile(r"^(\d{1,2})\s*[.)]\s*(?:\|\s*)?(?P<t>\S.*)$")
LETTERED = re.compile(r"^[a-h]\s*[.)]\s*(?:\|\s*)?(?P<t>\S.*)$")
CONTACT = re.compile(r"^Point of Contact for (?P<who>Sales|Technical)\s*:\s*(?P<name>.*)$", re.I)
NOISE = re.compile(r"^(Page \d+ of \d+|[•\-]|[a-h]\s*[.)]|\d{1,2}\s*[.)])$", re.I)
END = re.compile(r"^(Signed for|For\s+E\s*Mechanic|Authori[sz]ed|This is System)", re.I)
COMPANY_LINE = re.compile(r"^(Emechanicz|No\.\s*\d|M\s*:|\d+(st|nd|rd|th) cross)", re.I)


def is_detailed(lines: list[str]) -> bool:
    return any(l.strip().lower() == "prepared for" for l in lines) or any(
        re.search(r"Price Details for Scope of Work", l, re.I) for l in lines)


def _clean(lines: list[str]) -> list[str]:
    out = []
    for raw in lines:
        line = raw.replace(" | ", " ").strip(" |").strip()
        line = re.sub(r"^[•]\s*", "• ", line)
        if line and not NOISE.match(line):
            out.append(line)
    return out


def _sections(lines: list[str]) -> dict[str, list[str]]:
    found: dict[str, list[str]] = {"cover": []}
    current = "cover"
    for line in lines:
        m = SECTION.match(line)
        if m:
            current = SECTION_KEYS[" ".join(m.group("key").lower().split())]
            found[current] = []
        else:
            found.setdefault(current, []).append(line)
    return found


def _cover(cover: list[str]) -> tuple[str, str]:
    """(project title, customer name) from the cover page lines."""
    start = next((i for i, l in enumerate(cover) if l.lower() == "prepared for"), None)
    attn = next((i for i, l in enumerate(cover) if KIND_ATTN.match(l)), None)
    customer = cover[attn - 1] if attn else ""
    if start is None or attn is None:
        return "", customer
    project = []
    for line in cover[start + 1:attn - 1]:
        if COMPANY_LINE.match(line):
            break
        project.append(line)
    return "\n".join(project), customer


def _payment(lines: list[str], joiner: str) -> dict:
    terms, after, order, bank = [], [], [], []
    contacts = {"sales": {"name": "", "mobile": "", "email": ""}, "technical": {"name": "", "mobile": "", "email": ""}}
    closing: list[str] = []
    state, who = "terms", None
    for line in lines:
        if END.match(line):
            break
        if re.match(r"^If you require", line, re.I) or state == "closing":
            state = "closing"
            closing.append(line)
            continue
        c = CONTACT.match(line)
        if c:
            state, who = "contact", c.group("who").lower()
            contacts[who]["name"] = c.group("name").strip()
            continue
        if state == "contact" and re.match(r"^(Mobile|Email)\s*:", line, re.I):
            key, value = line.split(":", 1)
            contacts[who]["mobile" if key.strip().lower() == "mobile" else "email"] = value.strip()
            continue
        if re.match(r"^Our Bank Details", line, re.I):
            state = "bank"
            continue
        m = NUMBERED.match(line)
        if m:
            text = re.sub(r"^\d+(?=[A-Za-z])", "", m.group("t")).strip()
            (terms if state == "terms" else after).append(text)
            state = "terms" if state == "terms" else "after"
            continue
        if state == "bank":
            letter = LETTERED.match(line)
            if letter:
                bank.append(letter.group("t").strip())
            elif line.startswith("(") and bank:
                bank[-1] += " " + line
            else:
                bank.append(line)
            continue
        if state == "terms" and terms and re.search(r"order to be placed on", terms[-1], re.I):
            state = "order"
        if state == "order":
            order.append(line)
        elif state == "terms" and terms:
            terms[-1] += joiner + line
        elif state == "after" and after:
            after[-1] += joiner + line
    return {"terms": terms, "terms_after": after, "order_address": "\n".join(order),
            "sales_contact": contacts["sales"], "technical_contact": contacts["technical"],
            "bank_details": bank, "closing": " ".join(closing)}


def parse_detailed(raw_lines: list[str], source: str) -> dict:
    """Detailed fields, numbered terms and customer name from a proposal's text."""
    lines = _clean(raw_lines)
    s = _sections(lines)
    project, customer = _cover(s.get("cover", []))
    wrapped = source == ".pdf"  # PDF text is wrapped visual lines; Word lines are real paragraphs/lines
    intro_lines = s.get("introduction", [])
    introduction = " ".join(intro_lines) if wrapped else "\n\n".join(intro_lines)
    deliverables = [re.sub(r"^•\s*", "", l) for l in s.get("list", []) if not l.endswith(":") or l.startswith("•")]
    pay = _payment(s.get("payment", []), " " if wrapped else "\n")
    details = {"project_title": project, "introduction": introduction, "overview": "\n".join(s.get("overview", [])),
               "deliverables": deliverables, **{k: v for k, v in pay.items() if k != "terms"}}
    sample = next((m.group(0) for l in lines for m in [re.search(r"\S*(?:" + GARBLED.pattern + r")\S*", l)] if m), None)
    warnings = [f'Some words look garbled (for example "{sample}"). This happens with some PDF exports: '
                "check the text, or upload the original Word file instead."] if sample else []
    return {"customer_name": re.sub(r"\.{2,}", ".", customer).strip(" ,"), "terms": pay["terms"], "details": details,
            "warnings": warnings}
