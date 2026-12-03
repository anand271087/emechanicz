-- Purchase orders that eMechanicz raises on its vendors: vendor list, PO lines, goods received and payments.
-- RLS on with no policies, like every table: all access goes through the backend.

create table if not exists vendors (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  address text not null default '',
  gstin text not null default '',
  state text not null default '',
  contact_person text not null default '',
  phone text not null default '',
  email text not null default '',
  payment_terms text not null default '',
  bank_details text not null default '',
  notes text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists purchase_orders (
  id uuid primary key default gen_random_uuid(),
  po_no text not null unique,
  po_date date not null,
  vendor_id uuid not null references vendors(id) on delete restrict,
  quote_id uuid references quotes(id) on delete set null,   -- the customer job this purchase is for
  reference text not null default '',
  delivery_address text not null default '',
  delivery_date date,
  gst_percent numeric(5,2) not null default 18,
  subtotal numeric(14,2) not null default 0,
  gst_amount numeric(14,2) not null default 0,
  grand_total numeric(14,2) not null default 0,
  amount_in_words text not null default '',
  terms jsonb not null default '[]',
  notes text not null default '',
  status text not null default 'draft' check (status in ('draft', 'approved', 'sent', 'cancelled')),
  approved_by uuid,
  approved_at timestamptz,
  sent_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists purchase_orders_vendor_idx on purchase_orders(vendor_id);
create index if not exists purchase_orders_quote_idx on purchase_orders(quote_id);

create table if not exists po_items (
  id uuid primary key default gen_random_uuid(),
  po_id uuid not null references purchase_orders(id) on delete cascade,
  sl_no int not null,
  description text not null,
  part_no text not null default '',
  hsn text not null default '',
  unit text not null default 'Nos',
  qty numeric(12,2) not null,
  unit_price numeric(14,2) not null,
  total numeric(14,2) not null
);
create index if not exists po_items_po_idx on po_items(po_id);

create table if not exists po_receipts (
  id uuid primary key default gen_random_uuid(),
  po_id uuid not null references purchase_orders(id) on delete cascade,
  item_id uuid not null references po_items(id) on delete cascade,
  qty numeric(12,2) not null check (qty > 0),
  received_on date not null,
  note text not null default '',
  created_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists po_receipts_po_idx on po_receipts(po_id);

create table if not exists po_payments (
  id uuid primary key default gen_random_uuid(),
  po_id uuid not null references purchase_orders(id) on delete cascade,
  paid_on date not null,
  amount numeric(14,2) not null check (amount > 0),
  mode text not null default '',
  reference text not null default '',
  note text not null default '',
  created_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists po_payments_po_idx on po_payments(po_id);

alter table vendors enable row level security;
alter table purchase_orders enable row level security;
alter table po_items enable row level security;
alter table po_receipts enable row level security;
alter table po_payments enable row level security;

insert into app_settings (key, value) values
 ('po_seq', '{"prefix": "PO", "fy": "26-27", "seq": 0}'),
 ('po_defaults', '{
    "gst_percent": 18,
    "delivery_address": "Emechanicz Test Solutions Pvt Ltd,\nNo.190/3, Kalkere Village, Horamavu Post,\nBangalore 560016.",
    "terms": [
      "Delivery: As per the delivery date mentioned above",
      "Payment Terms: Net 30 Days from the date of receipt of material and invoice",
      "Please mention our PO number on your invoice and delivery challan",
      "Material will be accepted subject to our inspection",
      "GST No. : 29AADCE7362F1ZI"
    ]
  }')
on conflict (key) do nothing;
