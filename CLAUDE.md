# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

eMechanicz CRM: a sales portal for Emechanicz Test Solutions. The main module is a quotation builder (create, preview, download as PDF/Word, email), plus customers, items, BOM, quotation upload/import, an admin dashboard and settings. README.md has setup, env vars and deployment (Render backend, Vercel/Netlify frontend).

```
frontend/  React 19 + Vite + TypeScript + Tailwind v4 (Supabase Auth for sign-in only)
backend/   FastAPI (Python 3.12+): all data access, PDF/Word generation, email, file import
supabase/  SQL migrations, applied by hand in order (001_… upward) in the Supabase SQL editor (006 cost sheets, 007 purchase orders, 008 customer POs + PO customer links, 009 PO location/files/standard terms, 010 Document Studio, 011 delivery challans, 012 vendor specialisation/location, 013 PO goods-received entries, 014 vendor projects, 015 people + leave, 016 document folders + activity)
docs/superpowers/  design specs and plans for past features
```

## Commands

Backend (run from `backend/`, uses `.venv`):
```bash
./run.sh                                        # uvicorn --reload on :8000 (docs at /docs)
.venv/bin/pytest                                # all tests (integration tests excluded by default)
.venv/bin/pytest tests/test_quotes_api.py::test_create_computes_subtotal_and_words
.venv/bin/pytest -m "not pdf"                   # skip tests needing WeasyPrint/Pango system libs
.venv/bin/pytest -m integration                 # hits live Supabase (needs real .env)
.venv/bin/python -m scripts.seed_admin          # create the first admin account
.venv/bin/python -m scripts.render_sample [out_dir]  # sample quote as PDF + DOCX, to check layout by eye
```
PDF generation needs Pango (`brew install pango`). Reading old `.doc` uploads needs `antiword`.

Frontend (run from `frontend/`):
```bash
npm run dev        # :5173
npm run build      # tsc -b && vite build
npm run lint       # oxlint
npm test           # vitest run; single file: npx vitest run src/lib/inr.test.ts
```

## Architecture

**Auth and data access.** The browser uses Supabase only to sign in. Every data call goes through `frontend/src/lib/api.ts` (`apiFetch`/`api`) to the FastAPI backend with the Supabase access token as a Bearer header; a 401 signs the user out. The backend (`app/deps.py`) verifies the ES256 JWT against the project's JWKS and requires `app_metadata.role` to be `admin` or `user` (self-sign-ups have no role and get 403). The backend talks to Postgres with the service-role key via `get_db()`. RLS is enabled with **no policies** on every table, so the anon key can read nothing — new tables must follow the same rule.

**Module access.** Admins can use everything; each other member has a list of granted module keys in Supabase `app_metadata.modules` (missing → `DEFAULT_MODULES`: quotations, leave, tasks), so it travels in the JWT and changes apply on the next token refresh. The keys are listed twice and must match: `MODULE_KEYS` in `backend/app/deps.py` and `ModuleKey` in `frontend/src/modules/registry.tsx`. The backend enforces them with `require_module(key)` as a router dependency in `app/main.py`; the frontend hides tiles/nav via `canOpen` and `components/ModuleGate.tsx` sends members home from modules they lack. A registry entry with `ready: false` gets a "Coming soon" page from `ModuleGate` until it is built.

**Backend layering.** `routers/` (HTTP under `/api/v1/<module>`, `Depends(get_current_user)` or `require_admin`) → `services/` (logic and supabase-py queries) with `schemas/` holding Pydantic request models. Routers are registered in `app/main.py`. Unhandled exceptions are turned into a JSON 500 by middleware registered before CORS so errors keep CORS headers.

**App settings.** Company details, terms, quote numbering state (`quote_seq`), detailed-format defaults, `import_owner`, etc. live as JSON rows in the `app_settings` table, read through `services/app_settings.py` (`get_setting` raises 500 if a migration was skipped).

**Money and refs.** Totals are computed server-side with `Decimal`, rounded half-up to paise (`services/quote_logic.py`); amounts in words use the Indian system (lakh/crore). Ref numbers look like `ETS/P302/26-27` and follow the Indian financial year (Apr–Mar) in IST (`services/ref_no.py`); `services/quotes.py` suggests the next free ref and bumps `quote_seq`. Quotes are INR or USD; dashboard totals never mix currencies.

**Document generation — two formats × two outputs.** Quotes are `Standard` (one page) or `Detailed` (multi-page proposal), and each renders to:
- PDF/HTML preview: Jinja templates in `app/templates/` (`quote.html`, `quote_detailed.html`, `_bom_annexure.html`) rendered by WeasyPrint in `services/pdf.py`.
- Word: built in code with python-docx in `services/docx_gen.py` (Standard) and `services/docx_detailed.py` (Detailed), which reuse helpers from `pdf.py` (`fill_placeholders`, `part_columns`) and `docx_gen.py`.

Both share `services/quote_layout.table_rows` (merged "shared price" rows: `span` N on the first row, 0 on covered rows) and `services/formatting.py`. A layout change usually has to be made in both the template and the docx builder. Detailed-format text supports `{customer}`, `{project}`, `{currency}` placeholders. The optional BOM prints as an annexure only when enabled; BOM margin is never printed.

**Cost sheet (pricing template).** Each quotation can have one internal cost sheet (`quote_pricing.sheet`, JSON: header, section/part rows, extras, margin %, optional rupees-per-dollar rate, target quote line), separate from the BOM and never printed. Selling price per fixture = (parts total + extras) × (1 + margin %), rounded half-up to paise in `services/pricing.summary`; `frontend/src/modules/quotations/pricingLogic.ts` mirrors that maths with BigInt paise and must stay in step. Saving with `apply_price` sets the target line's unit price (converted for USD quotes) and recomputes the quote subtotal and amount in words. `services/pricing_excel.py` writes and reads the company's fixture cost-sheet layout (columns B–J, "Particulars" header row, live formulas, pricing block under the total); a written file must read back identically. Named reusable sheets live in `pricing_templates`. Duplicating a quote copies its sheet.

**Purchase orders.** POs eMechanicz raises on vendors (`/api/v1/purchase-orders`, `/api/v1/vendors`, module key `purchase_orders`; service `services/purchase_orders.py`, document `templates/purchase_order.html` via `services/po_document.py` on the quotation letterhead). Numbers are `ETS/PO/001/26-27` from the `po_seq` setting, restarting each financial year. Qty and rate are rounded to paise before multiplying (so the printed qty × rate equals the amount); one GST % on the subtotal. Status is stored as draft → approved (admin only) → sent, or cancelled; "partly received / received" is derived from `po_receipts`. Editing an approved PO sends it back to draft; sent POs and POs with receipts are locked. Drafts print with a DRAFT watermark and can't be emailed. Receipts and payments are allowed only on approved/sent POs and can't exceed what's pending / the balance. Emailing an approved PO marks it sent. Each goods-received entry is a `po_grns` row (date, vendor DC no/date, note) holding its `po_receipts` lines (`grn_id`) and the uploaded DC (`po_files.grn_id`; `files` on the PO lists only files without a grn); `POST /receipts` returns `grn_id`, DC files go to `/receipt-entries/{gid}/files`, `DELETE /receipt-entries/{gid}` removes the entry, its lines and stored files. A PO may link to a quotation (`quote_id`, set null if the quote is deleted); the quote page lists them. `quote-options` lets PO users pick a quotation without the Quotations module. Defaults (GST %, billing address/contact, TIN line, deliver-to, terms) are the `po_defaults` setting. The document (`purchase_order.html`) copies the company's boxed Excel PO: supplier left, BILLING ADDRESS right, a Note row (notes, delivery date/address, reference), Total (A) + CGST/SGST (B, C) or IGST (B), payment terms row. `tax_split` is `cgst_sgst` (each half rounded to paise, then doubled) or `igst`; `poLogic.poTotals` mirrors it. Each PO also has `location` (place of supply, default from `po_defaults.location`), a Deliver To address (empty = our delivery/billing address), attached files (vendor quotation etc., `po_files` in the private `po-files` bucket), and can record `customer_id`, `project_name`, `customer_po_no` (typed; linked to a saved customer PO with the same number as `customer_po_id`) (not printed) so `/purchase-orders/summary` can total purchases per customer → customer PO / project. `SendEmailDialog` is shared: pass the document's `apiBase`. Old POs can be uploaded several at once (`/purchase-orders/import`, admin only): `services/po_reader.py` reads the boxed PO layout from PDF/Excel/Word (reusing `quote_reader` extractors; PDF cells keep line breaks), `services/po_import.py` matches the vendor (GSTIN, then name) and saves each checked draft as Sent dated as printed, adding the vendor if new; the page then attaches the original file.

`POST /purchase-orders/preview?format=pdf|html` renders the unsaved form (DRAFT) for the builder's Download PDF. Vendors have their own page (`/vendors`, sidebar under Purchase; the UI calls POs "Vendor Purchase Orders") and can be imported from Excel/CSV (`services/vendor_import.py`, matched by name; template at `/vendors/template.xlsx`). The Vendor list is an editable table (name, specialisation, location, credit terms; the rest under More; each cell saves on blur via `PUT /vendors/{id}`) with per-column filters. `/vendors/export.xlsx` writes every vendor in the template's columns and reads back unchanged; `/vendors/import` with `mode=overwrite` makes each column the file has match it (blank cells empty the detail), `mode=merge` (default) takes only filled cells; credit terms are `payment_terms`, picked from Advance / 30 / 45 / 60 / 90 days (other wording is kept). The importer finds columns by heading, folds a bank's A/C number into bank details, reads Proficiency as `specialisation`, normalises credit terms (`credit_terms()`), merges a vendor listed twice, and uses the one unheaded column with values when a heading's own column is empty.

**Customer POs.** POs received from customers (`/api/v1/customer-pos`, module key `customer_pos`, service `services/customer_pos.py`): customer, PO no (unique per customer), date, project, value, status (received / in_progress / on_hold / cancelled / closed), plus any number of files of any type in the private Supabase Storage bucket `customer-pos` (no storage policies; upload/download only through the backend, 25 MB each). Deleting one removes its files and unlinks vendor POs. Tests use `FakeStorage` (`db.storage`) in `tests/fakes.py`.

**Document Studio.** Reference files (`/api/v1/document-studio`, module key `documents`, service `services/documents_store.py`, private bucket `documents`, 50 MB each): area `standard` (Word/PDF only, one shared list) and area `program` (any type, inside `doc_folders`, one per customer; a folder must be empty to delete). Only the uploader or an admin can delete a file. Standard Documents can also sit in category folders (`doc_folders.area`; folder names unique per area; `/documents?area=standard` without folder_id lists the unfiled ones). Every upload, open (`inline`), download (incl. each file of a folder's `/folders/{id}/zip`) and delete is written to `doc_activity` (kept after the file goes); `/activity` and `/activity/summary?period=month|quarter|year` (financial-year quarters, IST) are admin-only.

**Delivery challans.** Outward (goods we send) and inward (goods we receive) delivery notes (`/api/v1/delivery-challans`, module key `delivery_challans`, service `services/delivery_challans.py`, document `templates/delivery_challan.html` via `services/dc_document.py`, laid out like the company's Excel DC). Numbers are `ETS-DC-001/26-27` (outward) and `ETS-IN-001/26-27` (inward) from the `dc_seq` setting (`{fy, outward, inward}`), restarting each financial year; the direction can't change after saving. `dc_type` is returnable / non_returnable; `return_status` (pending / overdue / returned) is derived from `expected_return_date` and `returned_on`. The party is a saved customer, a saved vendor or typed ("other"). Reference files (`dc_files`, private bucket `dc-files`, 25 MB each) get a fixed `idx` 1, 2, 3… (a deleted index isn't reused) plus a caption, and print as a reference index. `POST /delivery-challans/preview` renders the unsaved form. Header lines and default remarks are in the `dc_defaults` setting.

**Vendor projects.** Work given to a vendor from the Vendor list (`/api/v1/vendor-projects`, module key `subvendor_projects`, routes `/subvendor-projects`, service `services/vendor_projects.py`): title, details, parts (`vp_parts`: qty, delivered qty ≤ qty), given/due/completed dates and status (not_started / in_progress / on_hold / completed / cancelled; `overdue` and `days_left` derived), customer + customer PO (typed number links to a saved one, as on POs), dated progress notes (`vp_notes`) and design files (`vp_files`, private bucket `vendor-project-files`, 50 MB each). `/options` gives vendors and customer POs to members without the PO module. A vendor with projects can't be deleted.

**People and Leave.** `people` (`/api/v1/people`, admins only: address, DOB, emergency contact, joining date, team, designation, `active`, optional `user_id` login link; Excel template/export/import via `services/people.py`, matched by name, merge/overwrite like vendors, dates read from Excel dates or DD-MM-YYYY). Leave (`/api/v1/leave`, module key `leave`, service `services/leave.py`): members apply for themselves through their linked People record; admins apply for anyone (approved straight away) and approve/reject (reject needs a note). Types family_emergency / sick / casual / others; casual and others need `notice_days` notice (members only). Days skip `weekly_off` (Python weekday numbers); overlapping live requests are refused. Rules and yearly allowances per type are the `leave_settings` setting; balances count by the financial year of `from_date`. `/calendar` hides reasons of other people from members. `peopleLogic.ts` mirrors the day count.

**Import of existing quotations.** `services/quote_reader.py` reduces PDF/Excel/Word files to `lines` + `tables` (None marks merged cells) and one parser extracts a draft; `quote_reader_detailed.py` handles the Detailed layout. `services/quote_import.py` saves reviewed drafts (skips existing ref nos, fuzzy-matches customers, owner defaults to the `import_owner` setting). BOM and item lists have their own Excel readers (`bom_reader.py`, `item_import.py`); templates are in `frontend/public/*.xlsx`.

**Tests.** API tests never touch Supabase: `tests/fakes.py` provides an in-memory `FakeDB` mimicking the supabase-py query builder (including embedded selects declared in `RELATIONS`) and `make_client(role=...)` which overrides `get_db`/`get_current_user` and returns `(TestClient, db)`. If a service starts using a new query-builder method or embed, extend `FakeQuery`/`RELATIONS` too. `conftest.py` clears dependency overrides after each test.

**Spell check.** `index.html` sets `<html lang="en-IN" spellcheck="true">` (inherited by every editable field); the shared `Input`/`Textarea` in `components/ui.tsx` also set `autoCorrect` (mobile keyboards) and turn spell check off for numeric, email and phone fields.

**Frontend structure.** After login, `src/pages/Home.tsx` shows a tile grid of the member's modules grouped by area. Feature pages live in `src/modules/<module>/`; `src/modules/registry.tsx` drives the home grid, the grouped sidebar and the phone tabs (Home + first few built modules), and routes are declared in `src/App.tsx` inside the `ModuleGate` layout route. Shared UI is in `src/components/`, helpers (API client, auth context, INR formatting, types) in `src/lib/`.

## Adding a CRM module

1. `supabase/migrations/00N_<module>.sql` (enable RLS, no policies).
2. `app/schemas/<module>.py`, `app/services/<module>.py`, `app/routers/<module>.py`, then `app.include_router(..., dependencies=[Depends(require_module("<key>"))])` in `app/main.py`; tests in `backend/tests/` using `tests/fakes.py` (`make_client(modules=[...])` to test access).
3. Pages in `frontend/src/modules/<module>/`, flip its `registry.tsx` entry to `ready: true`, and add routes inside the `ModuleGate` block in `App.tsx`.

The remaining planned modules (Inventory, Project Tracking, Daily Tasks) already have keys and registry entries.
