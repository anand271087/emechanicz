-- Inventory: a master list of stock items and every movement in or out. Stock on hand = sum of movements.
-- Goods received on a vendor PO add stock (when the PO line is linked to a stock item); outward delivery
-- challan lines linked to an item take it out (and put it back when a returnable DC is marked returned);
-- stores staff also record stock in, issues to a project, returns and stock-take adjustments by hand.
create table if not exists stock_items (
  id uuid primary key default gen_random_uuid(),
  code text not null default '',
  name text not null,
  unit text not null default 'Nos',
  category text not null default '',
  location text not null default '',
  min_qty numeric(12,2) not null default 0 check (min_qty >= 0),
  notes text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists stock_items_code_key on stock_items (lower(code)) where code <> '';
create unique index if not exists stock_items_name_key on stock_items (lower(name));

create table if not exists stock_moves (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references stock_items(id) on delete restrict,
  on_date date not null,
  kind text not null check (kind in ('opening', 'in', 'po_receipt', 'issue', 'return', 'dc_out', 'dc_return', 'adjust')),
  qty numeric(12,2) not null check (qty <> 0),  -- + into stock, - out of stock
  project_id uuid references projects(id) on delete set null,
  person_id uuid references people(id) on delete set null,
  po_id uuid references purchase_orders(id) on delete cascade,
  po_receipt_id uuid references po_receipts(id) on delete cascade,
  dc_id uuid references delivery_challans(id) on delete cascade,
  material_request_id uuid references material_requests(id) on delete set null,
  note text not null default '',
  created_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists stock_moves_item_idx on stock_moves (item_id, on_date);
create index if not exists stock_moves_project_idx on stock_moves (project_id);
create index if not exists stock_moves_dc_idx on stock_moves (dc_id);
create index if not exists stock_moves_receipt_idx on stock_moves (po_receipt_id);

-- Which stock item a vendor PO line or a delivery challan line is.
alter table po_items add column if not exists stock_item_id uuid references stock_items(id) on delete set null;
alter table dc_items add column if not exists stock_item_id uuid references stock_items(id) on delete set null;

alter table stock_items enable row level security;
alter table stock_moves enable row level security;
