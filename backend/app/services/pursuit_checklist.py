"""Requirement questions for an enquiry: one list each for fixtures, ATE and custom solutions.

The lists live in the `pursuit_checklist` setting as {fixture: [...], ate: [...], custom: [...]} (migration 036);
each question is {key, q, hint, kind, options, upload_kind}:
  kind         text | date | yesno | choice (choice uses `options`)
  hint         the example shown in the empty answer box
  upload_kind  set when files can be attached to the question (a pursuit_files kind; files carry `question` = key)
An older setting (a plain list of question texts) is read as the same text questions for every group.
"""
GROUPS = {"fixture": "Fixture", "ate": "ATE", "custom": "Custom solution"}

# What the customer wants (pursuits.enquiry_type) → which question list it gets.
GROUP_OF = {
    "functional_fixture": "fixture", "toggle_fixture": "fixture", "ict_fixture": "fixture",
    "program_development": "ate", "ate_with_program": "ate",
}

KINDS = ("text", "date", "yesno", "choice")


def _q(key, q, hint="", kind="text", options=None, upload_kind=""):
    return {"key": key, "q": q, "hint": hint, "kind": kind, "options": options or [], "upload_kind": upload_kind}


OPERATION = _q("operation", "Operation", "e.g. Manual", "choice", ["Manual", "Semi-automatic", "Automatic"])
SAFETY = _q("safety", "Standards and safety requirements", "e.g. Light curtain, sensor switches")
DELIVERY = _q("delivery", "Delivery expected by", kind="date")
INSTALL = _q("install", "Installation, training and documents needed", kind="yesno")
DECISION = _q("decision", "Decision maker and competitors", "e.g. NCN, Mridiani")

DEFAULT_CHECKLIST = {
    "fixture": [
        _q("dut", "Part / product to be tested (DUT) and its variants",
           "e.g. PCB name or project name; upload a photo of the PCB", upload_kind="requirement"),
        _q("tests", "Tests to be done (functional, electrical, leak, dimensional…)",
           "e.g. Functional with top and bottom access, or top access only"),
        _q("fixtures", "Number of fixtures / do we need a custom or standard rack", "e.g. 2 fixtures, standard rack"),
        _q("spec", "BOM or test specification given by the customer",
           "e.g. BOM given, test spec not given; upload what they sent", upload_kind="bom"),
        _q("samples", "Customer drawings, 3D models or samples received",
           "e.g. PCB received, or we need to give a concept drawing", upload_kind="drawing"),
        OPERATION,
        _q("interfaces", "Interfaces: PLC, software, barcode, data logging", "e.g. LabVIEW program"),
        SAFETY, DELIVERY, INSTALL, DECISION,
    ],
    "ate": [
        _q("dut", "Product / board to be tested (DUT) and its variants",
           "e.g. PCB name or project name; upload a photo of the board", upload_kind="requirement"),
        _q("tests", "Tests and measurements to be done", "e.g. Functional test, power-on current, boundary scan"),
        _q("stations", "Number of stations / do we need a custom or standard rack", "e.g. 1 station, custom rack"),
        _q("spec", "Test specification or BOM given by the customer",
           "e.g. Test spec given, BOM not given; upload what they sent", upload_kind="bom"),
        _q("samples", "Customer drawings, 3D models or samples received",
           "e.g. 2 sample boards received", upload_kind="drawing"),
        _q("instruments", "Instruments and hardware needed", "e.g. NI PXI, DMM, power supply: theirs or ours"),
        _q("software", "Program / software", "e.g. LabVIEW, TestStand or Python; who keeps the source code"),
        OPERATION,
        _q("interfaces", "Interfaces: PLC, MES, barcode, data logging", "e.g. Barcode scan, results to their MES"),
        SAFETY, DELIVERY, INSTALL, DECISION,
    ],
    "custom": [
        _q("what", "What is to be built or supplied",
           "e.g. 19-inch rack with drawers; upload a photo or sketch", upload_kind="requirement"),
        _q("size", "Size, quantity and finish", "e.g. 42U, 2 nos, powder-coated grey"),
        _q("spec", "Drawing or specification given by the customer",
           "e.g. Drawing given; upload it", upload_kind="drawing"),
        _q("samples", "Samples or existing unit received", "e.g. Old rack to be reworked is at our site"),
        SAFETY, DELIVERY, INSTALL, DECISION,
    ],
}


def group_of(enquiry_type: str) -> str:
    return GROUP_OF.get(enquiry_type or "", "custom")


def normalise(value) -> dict:
    """The setting as {group: [question, ...]}, whatever shape it was saved in."""
    if isinstance(value, list):  # older plain list of question texts
        qs = [_q(f"q{i + 1}", str(t)) for i, t in enumerate(value) if str(t).strip()]
        return {g: [dict(q) for q in qs] for g in GROUPS}
    value = value or {}
    return {g: [_q(**{k: q.get(k) for k in ("key", "q", "hint", "kind", "options", "upload_kind") if q.get(k) is not None})
                for q in value.get(g, [])] for g in GROUPS}


def seed(questions: list[dict]) -> list[dict]:
    """A fresh, unanswered requirement list for an enquiry."""
    return [{**q, "a": ""} for q in questions]
