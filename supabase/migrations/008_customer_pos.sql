-- Customer POs (purchase orders received from customers) with their uploaded files, and the links that let
-- each purchase from a vendor be counted against a customer, project and customer PO.
-- RLS on with no policies, like every table: all access goes through the backend.

create table if not exists customer_pos (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references customers(id) on delete restrict,
  po_no text not null default '',
  po_date date,
  project_name text not null default '',
  description text not null default '',
  quote_id uuid references quotes(id) on delete set null,
  amount numeric(14,2),
  currency text not null default 'INR' check (currency in ('INR', 'USD')),
  status text not null default 'received'
    check (status in ('received', 'in_progress', 'on_hold', 'cancelled', 'closed')),
  notes text not null default '',
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists customer_pos_customer_idx on customer_pos(customer_id);

-- Files (PDF, Excel, Word, images, anything) kept in the private "customer-pos" storage bucket.
create table if not exists customer_po_files (
  id uuid primary key default gen_random_uuid(),
  customer_po_id uuid not null references customer_pos(id) on delete cascade,
  name text not null,
  path text not null unique,
  size bigint not null default 0,
  content_type text not null default 'application/octet-stream',
  uploaded_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists customer_po_files_po_idx on customer_po_files(customer_po_id);

alter table customer_pos enable row level security;
alter table customer_po_files enable row level security;

-- Private bucket: no storage policies, so only the backend (service role) can read or write it.
insert into storage.buckets (id, name, public, file_size_limit)
values ('customer-pos', 'customer-pos', false, 26214400)
on conflict (id) do nothing;

-- Our POs to vendors: which customer / project / customer PO the purchase is for, and how GST is printed.
alter table purchase_orders
  add column if not exists customer_id uuid references customers(id) on delete set null,
  add column if not exists project_name text not null default '',
  add column if not exists customer_po_id uuid references customer_pos(id) on delete set null,
  add column if not exists tax_split text not null default 'cgst_sgst' check (tax_split in ('cgst_sgst', 'igst')),
  add column if not exists payment_terms text not null default '';
create index if not exists purchase_orders_customer_idx on purchase_orders(customer_id);
create index if not exists purchase_orders_customer_po_idx on purchase_orders(customer_po_id);

-- PO document now has a billing address box and a TIN line; keep anything already set in po_defaults.
update app_settings
set value = jsonb_build_object(
  'billing_address', E'Emechanicz Test Solutions Pvt Ltd\nNo.190/3, 5th Cross, 1st Block, Akshaya Nagar\nRamamurthy Nagar, Bangalore-560016\nIndia',
  'billing_contact', '',
  'tin_line', 'TIN No. 29221241297 dt. 16/08/2018'
) || value
where key = 'po_defaults';

-- The placeholder delivery address and terms from 007, if never changed, are dropped: the new layout has a
-- billing address box and a payment terms row instead.
update app_settings
set value = value || '{"delivery_address": ""}'
where key = 'po_defaults'
  and value->>'delivery_address' = E'Emechanicz Test Solutions Pvt Ltd,\nNo.190/3, Kalkere Village, Horamavu Post,\nBangalore 560016.';
update app_settings
set value = value || '{"terms": []}'
where key = 'po_defaults'
  and value->'terms' = '["Delivery: As per the delivery date mentioned above", "Payment Terms: Net 30 Days from the date of receipt of material and invoice", "Please mention our PO number on your invoice and delivery challan", "Material will be accepted subject to our inspection", "GST No. : 29AADCE7362F1ZI"]'::jsonb;
