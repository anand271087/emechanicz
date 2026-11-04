-- Bill of Materials on quotations, optional part details on price lines, and a reusable parts list.
alter table quote_items add column if not exists ets_part_no text not null default '';
alter table quote_items add column if not exists material_part_no text not null default '';
alter table quote_items add column if not exists category text not null default '';

alter table quotes add column if not exists show_bom boolean not null default false;

create table if not exists quote_bom (
  id uuid primary key default gen_random_uuid(),
  quote_id uuid not null references quotes(id) on delete cascade,
  sl_no int not null,
  ets_part_no text not null default '',
  description text not null default '',
  material_part_no text not null default '',
  qty numeric(12,2),
  unit_price numeric(14,2),
  total numeric(14,2),
  category text not null default ''
);
create index if not exists quote_bom_quote_idx on quote_bom(quote_id);

create table if not exists parts (
  id uuid primary key default gen_random_uuid(),
  ets_part_no text not null,
  part_key text not null unique,
  description text not null default '',
  material_part_no text not null default '',
  category text not null default '',
  unit_price numeric(14,2),
  last_used_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

alter table quote_bom enable row level security;
alter table parts enable row level security;
