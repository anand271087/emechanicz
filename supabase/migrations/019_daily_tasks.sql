-- Daily tasks: work given to a person for a day or a week, marked done, with hours logged per day.
create table if not exists tasks (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references people(id) on delete cascade,
  title text not null,
  details text not null default '',
  project_id uuid references projects(id) on delete set null,
  kind text not null default 'daily' check (kind in ('daily', 'weekly')),
  start_on date not null,
  end_on date not null,
  planned_hours numeric(5,2),
  status text not null default 'open' check (status in ('open', 'done', 'cancelled')),
  done_on date,
  assigned_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_on >= start_on)
);
create index if not exists tasks_person_idx on tasks (person_id, start_on);
create index if not exists tasks_dates_idx on tasks (start_on, end_on);

create table if not exists task_logs (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references tasks(id) on delete cascade,
  person_id uuid not null references people(id) on delete cascade,
  on_date date not null,
  hours numeric(4,2) not null check (hours > 0 and hours <= 24),
  note text not null default '',
  created_at timestamptz not null default now(),
  unique (task_id, on_date)
);
create index if not exists task_logs_person_day_idx on task_logs (person_id, on_date);

alter table tasks enable row level security;
alter table task_logs enable row level security;
