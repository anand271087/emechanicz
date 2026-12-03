-- Internal cost sheet ("pricing template") per quotation, and reusable saved cost sheets.
-- Both are staff-only and never printed on a quotation. Access only through the backend.

create table if not exists quote_pricing (
  quote_id uuid primary key references quotes(id) on delete cascade,
  sheet jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create table if not exists pricing_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  name_key text not null unique,   -- lower-cased name, so "Fixture A" and "fixture a" are the same template
  sheet jsonb not null,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table quote_pricing enable row level security;
alter table pricing_templates enable row level security;
