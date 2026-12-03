-- Purchase orders: location (place of supply), customer PO number as typed, and attached files
-- (the vendor's quotation and anything else) in the private "po-files" storage bucket.
-- RLS on with no policies, like every table: all access goes through the backend.

alter table purchase_orders
  add column if not exists location text not null default 'Bangalore',
  add column if not exists customer_po_no text not null default '';

create table if not exists po_files (
  id uuid primary key default gen_random_uuid(),
  po_id uuid not null references purchase_orders(id) on delete cascade,
  name text not null,
  path text not null unique,
  size bigint not null default 0,
  content_type text not null default 'application/octet-stream',
  uploaded_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists po_files_po_idx on po_files(po_id);
alter table po_files enable row level security;

insert into storage.buckets (id, name, public, file_size_limit)
values ('po-files', 'po-files', false, 26214400)
on conflict (id) do nothing;

-- Default location, and Emechanicz standard PO terms when none have been set yet.
update app_settings set value = '{"location": "Bangalore"}'::jsonb || value where key = 'po_defaults';
update app_settings
set value = value || '{"terms": [
  "Please quote our PO number on your invoice, delivery challan and all correspondence.",
  "Delivery on or before the delivery date above. Inform us in advance of any delay.",
  "Material is accepted only after our inspection; rejected material will be returned at the supplier''s cost.",
  "The invoice must show our GSTIN and the HSN/SAC code of each item. GST as applicable.",
  "Goods must be packed to avoid damage in transit. Test or calibration certificates, where applicable, must come with the material.",
  "Warranty: 12 months from the date of supply against manufacturing defects.",
  "Prices are firm and fixed for this order. No change in quantity or price without our written approval.",
  "Subject to Bengaluru jurisdiction."
]}'::jsonb
where key = 'po_defaults' and coalesce(jsonb_array_length(value->'terms'), 0) = 0;
