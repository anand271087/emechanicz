-- Internal manufacturing: CNC and lathe jobs. Anyone raises a job (from the design or assembly team);
-- members with the "manufacturing" module (and admins) accept it, assign a machinist, complete it and
-- hand it to the store. Program / design files live in the private "manufacturing-files" bucket.
create table if not exists machine_jobs (
  id uuid primary key default gen_random_uuid(),
  machine text not null check (machine in ('cnc', 'lathe')),
  job_no text not null,
  requested_by uuid not null,
  requester_name text not null default '',
  team text not null default 'design' check (team in ('design', 'assembly', 'other')),
  customer_id uuid references customers(id) on delete set null,
  project_id uuid references projects(id) on delete set null,
  project_name text not null default '',
  part_name text not null,
  drawing_no text not null default '',
  material text not null default '',
  size text not null default '',
  qty numeric(12,2) not null check (qty > 0),
  unit text not null default 'Nos',
  needed_by date,
  urgent boolean not null default false,
  notes text not null default '',
  status text not null default 'requested'
    check (status in ('requested', 'accepted', 'completed', 'given_to_store', 'on_hold', 'cancelled')),
  status_note text not null default '',
  assigned_person_id uuid references people(id) on delete set null,
  accepted_on date,
  completed_on date,
  stored_on date,
  store_received_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists machine_jobs_no_idx on machine_jobs (lower(job_no));
create index if not exists machine_jobs_status_idx on machine_jobs (machine, status, needed_by);
create index if not exists machine_jobs_by_idx on machine_jobs (requested_by, created_at desc);

create table if not exists mj_notes (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references machine_jobs(id) on delete cascade,
  on_date date not null,
  text text not null,
  created_by uuid,
  by_name text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists mj_notes_job_idx on mj_notes (job_id);

create table if not exists mj_files (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references machine_jobs(id) on delete cascade,
  name text not null,
  path text not null,
  size bigint not null default 0,
  content_type text not null default 'application/octet-stream',
  uploaded_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists mj_files_job_idx on mj_files (job_id);

alter table machine_jobs enable row level security;
alter table mj_notes enable row level security;
alter table mj_files enable row level security;

-- Programs and CAD files can be large: 50 MB each.
insert into storage.buckets (id, name, public, file_size_limit)
values ('manufacturing-files', 'manufacturing-files', false, 52428800)
on conflict (id) do nothing;
