# Bill of Materials (BOM) on quotations: design

Date: 2026-11-04. Decisions agreed with the user in chat.

## Scope

1. Every quotation (Standard and Detailed) gets an optional **BOM section**: rows of
   serial no (automatic), ETS part number, description, material part no, quantity, unit price,
   total price (qty × unit price), category. Every field is optional.
2. Each **price-table line** gets optional ETS part number, material part no and category.
   They print as extra columns only when at least one line has a value, so existing quotes are unchanged.
3. **Printing:** per-quote switch `show_bom` (default off). When on, the PDF and Word documents add a page
   "Annexure: Bill of Materials" with the BOM table and BOM total. The margin is never printed.
4. **Category:** free text; the builder suggests categories already used.
5. **Parts list:** BOM rows with an ETS part number are remembered (description, material part no, category,
   last unit price). Typing an ETS part number or description suggests parts and fills the row.
   BOM rows can be uploaded from Excel (.xlsx/.xls); a template is downloadable.
6. **Totals:** BOM total, and internal margin = quote total − BOM total (with %), shown in the builder and
   quote page, for INR quotes only (no exchange rate for USD).
7. **Currency:** BOM prices are always INR.

## Data

- `quote_items`: `ets_part_no`, `material_part_no`, `category` (text, default '').
- `quotes.show_bom` boolean default false.
- `quote_bom`: `id, quote_id → quotes (cascade), sl_no, ets_part_no, description, material_part_no,
  qty, unit_price, total, category`.
- `parts`: `id, ets_part_no, part_key unique (lower/whitespace-collapsed ETS part no), description,
  material_part_no, category, unit_price, last_used_at, created_at`.

## API

- Quote create/update/duplicate accept and return `bom[]`, `show_bom`, and the item extras; `bom_total` is computed.
- `GET /api/v1/parts?q=` suggestions (ETS part no or description contains q; starts-with first; 5).
- `GET /api/v1/parts/categories` distinct categories from parts, BOM rows and items.
- `POST /api/v1/bom/read` reads BOM rows from an Excel upload (nothing saved).
