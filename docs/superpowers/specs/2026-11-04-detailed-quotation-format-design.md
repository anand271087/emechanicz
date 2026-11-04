# Detailed quotation format and currency: design

Date: 2026-11-04
Status: decisions agreed with the user in chat

## Goal

A second, longer quotation layout ("Detailed": a 3-page proposal, as in the customer proposal `.doc`
files) next to today's one-page "Standard" layout. A quote picks its format in the builder. Both formats
can be priced in INR or USD.

## Decisions (from the user)

1. Currency per quote, Standard and Detailed: INR (default) or USD.
2. Fixed Detailed text (cover address, intro, terms, order address, sales contact, bank details, closing)
   is set once in Settings, copied into each new Detailed quote, and editable per quote.
3. Sales and technical contacts are editable fields on each quote (sales prefilled; technical blank).
4. Ref numbers use the same sequence as Standard (`ETS/P###/FY`). Uploaded quotes keep their own ref.
5. The price table gets a Total row when it has more than one item.
6. Sections are numbered 1–5 correctly; no yellow highlights.
7. New quotes default to Standard.

## Data

- `quotes.format` text: `standard` | `detailed` (default `standard`).
- `quotes.currency` text: `INR` | `USD` (default `INR`).
- `quotes.details` jsonb, used by Detailed quotes:
  `project_title`, `introduction`, `overview`, `deliverables[]`, `order_address`,
  `sales_contact{name,mobile,email}`, `technical_contact{name,mobile,email}`, `bank_details[]`,
  `terms_after[]`, `closing`.
  The numbered terms before the contacts block are the existing `quotes.terms`; `terms_after` continues
  the numbering after the bank details (Purchase Order, Validity, Acceptance, Force Majeure).
- `app_settings.detailed_defaults`: the defaults above plus `cover_address` (company block on page 1)
  and `terms` (the first numbered terms).
- Text may contain `{customer}`, `{project}` and `{currency}`; they are filled in when the document is
  rendered, so changing the customer or project later updates the wording.

## Money

- Amount in words: Indian numbering (lakh/crore) for INR; international (thousand/million) for USD,
  with cents. The currency code (INR/USD) is printed in its own cell before the words, as today.
- Figures: Indian digit grouping for INR, western grouping for USD; Detailed price table prefixes `$`.
- Dashboard: values are summed per currency. INR stays the headline; USD totals show beside it when any exist.

## Documents

- Detailed PDF (WeasyPrint) and Word: logo top-right on every page, cover block, sections
  1 Introduction, 2 Overview, 3 Price Details (table, Total row if >1 item), 4 List of Deliverables,
  5 Payment terms and conditions (numbered terms, order address, contacts, bank details, more terms),
  closing, signature, system-generated note, "Page X of Y".
- In-app preview uses the same HTML as the PDF, as for Standard.

## Upload

- The reader recognises the Detailed layout ("Prepared for", "Price Details for Scope of Work",
  "List of Deliverables") in .doc/.docx/.pdf and fills every Detailed field, the currency (USD/Rupees
  headers or `$` values) and the items. The review screen shows the Detailed fields.
