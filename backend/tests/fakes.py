"""In-memory stand-in for the supabase-py query builder used by the API."""
import copy
import itertools
import re
from datetime import date
from types import SimpleNamespace

from fastapi.testclient import TestClient

from app import deps
from app.main import app
from app.services.ref_no import financial_year

# (table, embedded table) -> (cardinality, foreign key)
RELATIONS = {
    ("quotes", "customers"): ("one", "customer_id"),
    ("quotes", "quote_items"): ("many", "quote_id"),
    ("quotes", "quote_bom"): ("many", "quote_id"),
    ("purchase_orders", "vendors"): ("one", "vendor_id"),
    ("purchase_orders", "quotes"): ("one", "quote_id"),
    ("purchase_orders", "po_items"): ("many", "po_id"),
    ("purchase_orders", "po_receipts"): ("many", "po_id"),
    ("purchase_orders", "po_payments"): ("many", "po_id"),
    ("purchase_orders", "customers"): ("one", "customer_id"),
    ("purchase_orders", "po_files"): ("many", "po_id"),
    ("purchase_orders", "po_grns"): ("many", "po_id"),
    ("purchase_orders", "customer_pos"): ("one", "customer_po_id"),
    ("customer_pos", "customers"): ("one", "customer_id"),
    ("doc_folders", "customers"): ("one", "customer_id"),
    ("delivery_challans", "dc_items"): ("many", "dc_id"),
    ("delivery_challans", "dc_files"): ("many", "dc_id"),
    ("delivery_challans", "customers"): ("one", "customer_id"),
    ("delivery_challans", "vendors"): ("one", "vendor_id"),
    ("customer_pos", "quotes"): ("one", "quote_id"),
    ("customer_pos", "customer_po_files"): ("many", "customer_po_id"),
    ("leave_requests", "people"): ("one", "person_id"),
    ("projects", "customers"): ("one", "customer_id"),
    ("projects", "customer_pos"): ("one", "customer_po_id"),
    ("projects", "project_items"): ("many", "project_id"),
    ("projects", "project_stages"): ("many", "project_id"),
    ("vendor_projects", "vendors"): ("one", "vendor_id"),
    ("vendor_projects", "customers"): ("one", "customer_id"),
    ("vendor_projects", "customer_pos"): ("one", "customer_po_id"),
    ("vendor_projects", "vp_parts"): ("many", "project_id"),
    ("vendor_projects", "vp_notes"): ("many", "project_id"),
    ("vendor_projects", "vp_files"): ("many", "project_id"),
    ("material_requests", "projects"): ("one", "project_id"),
    ("material_requests", "purchase_orders"): ("one", "po_id"),
    ("material_requests", "customers"): ("one", "customer_id"),
    ("material_requests", "mr_files"): ("many", "request_id"),
    ("pursuits", "customers"): ("one", "customer_id"),
    ("pursuits", "quotes"): ("one", "quote_id"),
    ("pursuits", "customer_pos"): ("one", "customer_po_id"),
    ("pursuits", "pursuit_notes"): ("many", "pursuit_id"),
    ("pursuits", "pursuit_files"): ("many", "pursuit_id"),
    ("machine_jobs", "customers"): ("one", "customer_id"),
    ("machine_jobs", "projects"): ("one", "project_id"),
    ("machine_jobs", "people"): ("one", "assigned_person_id"),
    ("machine_jobs", "mj_notes"): ("many", "job_id"),
    ("machine_jobs", "mj_files"): ("many", "job_id"),
}

_ids = itertools.count(1)


class FakeQuery:
    def __init__(self, db, table):
        self.db, self.table = db, table
        self.op, self.payload, self.embeds = "select", None, []
        self.filters, self._order, self._limit, self._offset = [], None, None, 0

    def select(self, cols="*"):
        self.embeds = re.findall(r"(\w+)\(([^)]*)\)", cols)
        return self

    def insert(self, rows):
        self.op, self.payload = "insert", rows
        return self

    def upsert(self, rows, on_conflict="", ignore_duplicates=False):
        self.op, self.payload = "upsert", rows
        self._conflict, self._ignore = on_conflict, ignore_duplicates
        return self

    def update(self, values):
        self.op, self.payload = "update", values
        return self

    def delete(self):
        self.op = "delete"
        return self

    def eq(self, col, val):
        self.filters.append(lambda r: str(r.get(col)) == str(val))
        return self

    def neq(self, col, val):
        self.filters.append(lambda r: str(r.get(col)) != str(val))
        return self

    def gte(self, col, val):
        self.filters.append(lambda r: r.get(col) is not None and str(r.get(col)) >= str(val))
        return self

    def lte(self, col, val):
        self.filters.append(lambda r: r.get(col) is not None and str(r.get(col)) <= str(val))
        return self

    def range(self, start, end):
        self._offset, self._limit = start, end - start + 1
        return self

    def in_(self, col, values):
        wanted = {str(v) for v in values}
        self.filters.append(lambda r: str(r.get(col)) in wanted)
        return self

    def ilike(self, col, pattern):
        # Postgres ILIKE with backslash escapes: % and _ are wildcards unless escaped.
        regex = "".join(
            re.escape(tok[1]) if tok.startswith("\\") else ".*" if tok == "%" else "." if tok == "_"
            else re.escape(tok) for tok in re.findall(r"\\.|.", pattern, re.S))
        self.filters.append(lambda r: re.fullmatch(regex, str(r.get(col, "")), re.I | re.S) is not None)
        return self

    def order(self, col, desc=False):
        self._order = (col, desc)
        return self

    def limit(self, n):
        self._limit = n
        return self

    def _matches(self):
        return [r for r in self.db.tables[self.table] if all(f(r) for f in self.filters)]

    def _embed(self, row):
        row = copy.deepcopy(row)
        for name, _cols in self.embeds:
            kind, fk = RELATIONS[(self.table, name)]
            if kind == "one":
                row[name] = next((copy.deepcopy(r) for r in self.db.tables[name]
                                  if r["id"] == row.get(fk)), None)
                for inner in re.findall(r"(\w+)\(", _cols):  # one level of nesting, e.g. projects(customers(...))
                    if row[name] is not None and RELATIONS.get((name, inner), ("", ""))[0] == "one":
                        ifk = RELATIONS[(name, inner)][1]
                        row[name][inner] = next((copy.deepcopy(r) for r in self.db.tables[inner]
                                                 if r["id"] == row[name].get(ifk)), None)
            else:
                row[name] = [copy.deepcopy(r) for r in self.db.tables[name] if r[fk] == row["id"]]
        return row

    def execute(self):
        if self.db.fail_on and self.db.fail_on(self):
            raise RuntimeError("simulated db failure")
        rows = self.db.tables[self.table]
        if self.op == "insert":
            new = self.payload if isinstance(self.payload, list) else [self.payload]
            new = [{"id": f"id{next(_ids)}", **copy.deepcopy(r)} for r in new]
            rows.extend(new)
            data = new
        elif self.op == "upsert":
            data = []
            for r in (self.payload if isinstance(self.payload, list) else [self.payload]):
                hit = next((x for x in rows if x.get(self._conflict) == r[self._conflict]), None)
                if hit is None:
                    hit = {"id": f"id{next(_ids)}", **copy.deepcopy(r)}
                    rows.append(hit)
                elif not self._ignore:
                    hit.update(copy.deepcopy(r))
                else:
                    continue
                data.append(hit)
        elif self.op == "update":
            data = self._matches()
            for r in data:
                r.update(copy.deepcopy(self.payload))
        elif self.op == "delete":
            data = self._matches()
            self.db.tables[self.table] = [r for r in rows if r not in data]
            if self.table == "quotes":
                gone = {r["id"] for r in data}
                for child in ("quote_items", "quote_bom", "quote_pricing"):
                    self.db.tables[child] = [i for i in self.db.tables[child] if i["quote_id"] not in gone]
                for po in self.db.tables["purchase_orders"]:  # on delete set null
                    if po.get("quote_id") in gone:
                        po["quote_id"] = None
            if self.table == "purchase_orders":
                gone = {r["id"] for r in data}
                for child in ("po_items", "po_receipts", "po_payments", "po_files", "po_grns"):
                    self.db.tables[child] = [i for i in self.db.tables[child] if i["po_id"] not in gone]
            if self.table == "po_grns":
                gone = {r["id"] for r in data}
                for child in ("po_receipts", "po_files"):
                    self.db.tables[child] = [i for i in self.db.tables[child] if i.get("grn_id") not in gone]
            if self.table == "delivery_challans":
                gone = {r["id"] for r in data}
                for child in ("dc_items", "dc_files"):
                    self.db.tables[child] = [i for i in self.db.tables[child] if i["dc_id"] not in gone]
            if self.table == "vendor_projects":
                gone = {r["id"] for r in data}
                for child in ("vp_parts", "vp_notes", "vp_files"):
                    self.db.tables[child] = [i for i in self.db.tables[child] if i["project_id"] not in gone]
            if self.table == "projects":
                gone = {r["id"] for r in data}
                for child in ("project_items", "project_stages", "project_assignments"):
                    self.db.tables[child] = [i for i in self.db.tables[child] if i["project_id"] not in gone]
            if self.table == "tasks":
                gone = {r["id"] for r in data}
                self.db.tables["task_logs"] = [x for x in self.db.tables["task_logs"] if x["task_id"] not in gone]
            if self.table == "project_stages":
                gone = {r["id"] for r in data}
                self.db.tables["project_assignments"] = [a for a in self.db.tables["project_assignments"]
                                                         if a["stage_id"] not in gone]
            if self.table in ("customers", "customer_pos"):  # projects: on delete set null
                gone = {r["id"] for r in data}
                col = "customer_id" if self.table == "customers" else "customer_po_id"
                for pr in self.db.tables["projects"]:
                    if pr.get(col) in gone:
                        pr[col] = None
            if self.table in ("customers", "customer_pos"):  # vendor projects: on delete set null
                gone = {r["id"] for r in data}
                col = "customer_id" if self.table == "customers" else "customer_po_id"
                for vp in self.db.tables["vendor_projects"]:
                    if vp.get(col) in gone:
                        vp[col] = None
            if self.table == "customer_pos":
                gone = {r["id"] for r in data}
                self.db.tables["customer_po_files"] = [f for f in self.db.tables["customer_po_files"]
                                                       if f["customer_po_id"] not in gone]
                for po in self.db.tables["purchase_orders"]:  # on delete set null
                    if po.get("customer_po_id") in gone:
                        po["customer_po_id"] = None
            if self.table in ("po_receipts", "po_grns", "purchase_orders", "delivery_challans"):  # stock moves cascade
                live = {r["id"] for r in self.db.tables["po_receipts"]}
                pos = {r["id"] for r in self.db.tables["purchase_orders"]}
                dcs = {r["id"] for r in self.db.tables["delivery_challans"]}
                self.db.tables["stock_moves"] = [
                    m for m in self.db.tables["stock_moves"]
                    if (not m.get("po_receipt_id") or m["po_receipt_id"] in live) and (not m.get("po_id") or m["po_id"] in pos)
                    and (not m.get("dc_id") or m["dc_id"] in dcs)]
            if self.table == "po_items":
                gone = {r["id"] for r in data}
                self.db.tables["po_receipts"] = [i for i in self.db.tables["po_receipts"] if i["item_id"] not in gone]
        else:
            data = [self._embed(r) for r in self._matches()]
            if self._order:
                col, desc = self._order
                data.sort(key=lambda r: str(r.get(col, "")), reverse=desc)
            if self._limit is not None:
                data = data[self._offset: self._offset + self._limit]
        return SimpleNamespace(data=copy.deepcopy(data))


class FakeUser(SimpleNamespace):
    def __init__(self, id, email, name="", role="user"):
        super().__init__(id=id, email=email, user_metadata={"name": name} if name else {},
                         app_metadata={"role": role}, created_at="2026-09-25", last_sign_in_at=None)


class FakeAuthAdmin:
    def __init__(self):
        self.users: list[FakeUser] = []

    def list_users(self, page=None, per_page=None):
        return list(self.users)

    def create_user(self, attrs):
        user = FakeUser(f"u{len(self.users) + 100}", attrs["email"], role=attrs["app_metadata"]["role"])
        user.user_metadata = dict(attrs.get("user_metadata") or {})
        self.users.append(user)
        return SimpleNamespace(user=user)

    def update_user_by_id(self, uid, attrs):
        user = next((u for u in self.users if u.id == uid), None)
        if user is None:
            raise RuntimeError("User not found")
        if "user_metadata" in attrs:
            user.user_metadata = {**user.user_metadata, **attrs["user_metadata"]}
        if "app_metadata" in attrs:  # GoTrue merges top-level app_metadata keys
            user.app_metadata = {**user.app_metadata, **attrs["app_metadata"]}
        return SimpleNamespace(user=user)


class FakeAuth:
    """db.auth with db.auth.users as a shortcut to the admin user list."""

    def __init__(self):
        self.admin = FakeAuthAdmin()

    @property
    def users(self):
        return self.admin.users

    @users.setter
    def users(self, value):
        self.admin.users = value


class FakeBucket:
    def __init__(self, files: dict):
        self.files = files

    def upload(self, path, content, options=None):
        if path in self.files:
            raise RuntimeError("The resource already exists")
        self.files[path] = bytes(content)

    def download(self, path):
        if path not in self.files:
            raise RuntimeError("Object not found")
        return self.files[path]

    def remove(self, paths):
        for p in paths:
            self.files.pop(p, None)


class FakeStorage:
    """db.storage: buckets of path -> bytes."""

    def __init__(self):
        self.buckets: dict[str, dict] = {}

    def from_(self, bucket):
        return FakeBucket(self.buckets.setdefault(bucket, {}))


class FakeDB:
    def __init__(self):
        self.tables = {"customers": [], "quotes": [], "quote_items": [], "app_settings": [],
                       "item_descriptions": [], "quote_bom": [], "parts": [], "quote_pricing": [],
                       "pricing_templates": [], "vendors": [], "purchase_orders": [], "po_items": [],
                       "po_receipts": [], "po_payments": [], "po_grns": [], "customer_pos": [], "customer_po_files": [], "po_files": [],
                       "doc_folders": [], "documents": [], "doc_activity": [],
                       "delivery_challans": [], "dc_items": [], "dc_files": [],
                       "vendor_projects": [], "vp_parts": [], "vp_notes": [], "vp_files": [],
                       "people": [], "leave_requests": [], "holidays": [],
                       "projects": [], "project_items": [], "project_stages": [], "project_assignments": [],
                       "tasks": [], "task_logs": [], "material_requests": [], "mr_files": [], "machine_jobs": [], "mj_notes": [], "mj_files": [], "stock_items": [], "stock_moves": [], "stock_item_images": [],
                       "pursuits": [], "pursuit_notes": [], "pursuit_files": []}
        self.fail_on = None
        self.auth = FakeAuth()
        self.storage = FakeStorage()
        self.seed_settings()

    def table(self, name):
        return FakeQuery(self, name)

    def seed_settings(self):
        self.tables["app_settings"] = [
            {"key": "company", "value": {
                "name": "Emechanicz Test Solutions Pvt Ltd",
                "signatory_name": "EMechanicZ Test Solution Pvt ltd",
                "footer_address": "1st Floor, Ramamurthy Nagar, Bengaluru – 560016,",
                "phone": "+91 9844561185", "emails": "Sales@emechanicz.com",
                "gst_no": "29AADCE7362F1ZI",
                "closing_line": "Thanking you.", "system_generated_note": "System generated."}},
            {"key": "quote_seq", "value": {"prefix": "P", "fy": financial_year(date.today()),
                                           "seq": 301}},
            {"key": "default_intro", "value": "Dear Sir,"},
            {"key": "default_terms", "value": ["Delivery: 3-4 Weeks"]},
            {"key": "po_seq", "value": {"prefix": "PO", "fy": "26-27", "seq": 0}},
            {"key": "dc_seq", "value": {"fy": "26-27", "outward": 0, "inward": 0}},
            {"key": "dc_defaults", "value": {"header_lines": ["No.190/3, Akshaya Nagar"], "vat_line": "VAT No. : 1",
                                             "outward_remarks": "Received in good condition",
                                             "inward_remarks": "Received the above material in good condition"}},
            {"key": "leave_settings", "value": {"allowance": {"family_emergency": 3, "sick": 6, "casual": 12,
                                                              "others": None}, "notice_days": 2, "weekly_off": [6]}},
            {"key": "po_defaults", "value": {"gst_percent": 18, "delivery_address": "ETS, Bangalore",
                                             "terms": ["Payment: Net 30 Days"]}},
            {"key": "project_stages", "value": [{"name": "Design", "steps": ["Concept", "2D drawing", "3D drawing"]},
                                                {"name": "CNC activity", "steps": ["Main board", "Top plate"]},
                                                {"name": "Assembly", "steps": []},
                                                {"name": "Shipment", "steps": ["Packing"]}]},
            {"key": "roles", "value": [{"name": "Engineer", "modules": ["projects", "leave", "tasks"], "can_assign_tasks": False}]},
            {"key": "pursuit_handlers", "value": ["Ramya", "Yuvaraj", "Sam"]},
            {"key": "pursuit_checklist", "value": ["Part to be tested", "Number of fixtures", "Delivery expected by"]},
        ]


def make_client(role="user", modules=None, can_assign_tasks=False, user_id="u1"):
    db = FakeDB()
    app.dependency_overrides[deps.get_db] = lambda: db
    app.dependency_overrides[deps.get_current_user] = lambda: deps.CurrentUser(
        id=user_id, email="u@x.com", role=role,
        modules=deps.DEFAULT_MODULES if modules is None else modules,
        can_assign_tasks=role == "admin" or can_assign_tasks)
    return TestClient(app), db
