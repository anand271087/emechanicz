-- Delivery challans (delivery notes): outward (goods we send) and inward (goods we receive), with items and,
-- for reference, indexed files (images, documents) in the private "dc-files" storage bucket.
-- RLS on with no policies, like every table: all access goes through the backend.

create table if not exists delivery_challans (
  id uuid primary key default gen_random_uuid(),
  direction text not null check (direction in ('outward', 'inward')),
  dc_no text not null unique,
  dc_date date not null,
  dc_type text not null default 'non_returnable' check (dc_type in ('returnable', 'non_returnable')),
  party_type text not null default 'customer' check (party_type in ('customer', 'vendor', 'other')),
  customer_id uuid references customers(id) on delete set null,
  vendor_id uuid references vendors(id) on delete set null,
  party_name text not null,
  party_address text not null default '',
  kind_attn text not null default '',
  party_phone text not null default '',
  party_gstin text not null default '',
  po_no text not null default '',            -- customer's PO no (outward) or our PO no (inward)
  party_dc_no text not null default '',      -- inward: the sender's own DC number
  party_dc_date date,
  reference text not null default '',        -- others / DC reference / e-way bill
  vehicle_no text not null default '',
  expected_return_date date,
  returned_on date,
  remarks text not null default '',
  notes text not null default '',
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists delivery_challans_customer_idx on delivery_challans(customer_id);

create table if not exists dc_items (
  id uuid primary key default gen_random_uuid(),
  dc_id uuid not null references delivery_challans(id) on delete cascade,
  sl_no int not null,
  description text not null,
  part_no text not null default '',
  qty numeric(12,2) not null,
  unit text not null default 'Nos',
  remarks text not null default ''
);
create index if not exists dc_items_dc_idx on dc_items(dc_id);

create table if not exists dc_files (
  id uuid primary key default gen_random_uuid(),
  dc_id uuid not null references delivery_challans(id) on delete cascade,
  idx int not null,                          -- reference index shown as 1, 2, 3… on the challan
  name text not null,
  path text not null unique,
  size bigint not null default 0,
  content_type text not null default 'application/octet-stream',
  caption text not null default '',
  uploaded_by uuid,
  created_at timestamptz not null default now(),
  unique (dc_id, idx)
);

alter table delivery_challans enable row level security;
alter table dc_items enable row level security;
alter table dc_files enable row level security;

insert into storage.buckets (id, name, public, file_size_limit)
values ('dc-files', 'dc-files', false, 26214400)
on conflict (id) do nothing;

insert into app_settings (key, value) values
 ('dc_seq', '{"fy": "26-27", "outward": 0, "inward": 0}'),
 ('dc_defaults', '{
    "header_lines": ["No.190/3, 5th Cross, 1st Block, Akshaya Nagar,", "Ramamurthy Nagar,", "Bengaluru-560016 INDIA",
                     "Tel : +91 98445 61185", "Email : info@emechanicz.com", "Website : www.emechanicz.com"],
    "vat_line": "VAT No. : 29221241297",
    "outward_remarks": "Received in good condition",
    "inward_remarks": "Received the above material in good condition"
  }')
on conflict (key) do nothing;
