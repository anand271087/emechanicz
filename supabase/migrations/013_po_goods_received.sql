-- Goods received entries on vendor POs: one entry per delivery (date, the vendor's DC no / date, note), holding the
-- quantities received per line (po_receipts.grn_id) and the scanned DC or photos (po_files.grn_id, same private
-- "po-files" bucket). Receipts recorded before this keep grn_id null. RLS on with no policies, like every table.

create table if not exists po_grns (
  id uuid primary key default gen_random_uuid(),
  po_id uuid not null references purchase_orders(id) on delete cascade,
  received_on date not null,
  dc_no text not null default '',
  dc_date date,
  note text not null default '',
  created_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists po_grns_po_idx on po_grns(po_id);
alter table po_grns enable row level security;

alter table po_receipts add column if not exists grn_id uuid references po_grns(id) on delete cascade;
alter table po_files add column if not exists grn_id uuid references po_grns(id) on delete cascade;
