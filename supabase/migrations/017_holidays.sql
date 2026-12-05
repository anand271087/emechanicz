-- Company holidays: shown on the leave calendar and not counted as leave days.
create table if not exists holidays (
  id uuid primary key default gen_random_uuid(),
  on_date date not null unique,
  name text not null,
  created_at timestamptz not null default now()
);
create index if not exists holidays_on_date_idx on holidays (on_date);

alter table holidays enable row level security;  -- no policies: only the backend (service role) reads it
