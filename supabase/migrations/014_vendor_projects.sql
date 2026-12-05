-- Vendor projects: work given to a vendor (from the Vendor list), with parts and quantities, a timeline
-- (given / due / completed + status), the customer / customer PO it is for, dated progress notes and design
-- files in the private "vendor-project-files" bucket.
-- RLS on with no policies, like every table: all access goes through the backend.

create table if not exists vendor_projects (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  vendor_id uuid not null references vendors(id) on delete restrict,
  description text not null default '',
  customer_id uuid references customers(id) on delete set null,
  customer_po_id uuid references customer_pos(id) on delete set null,
  customer_po_no text not null default '',
  project_name text not null default '',
  given_on date not null default current_date,
  due_on date,
  completed_on date,
  status text not null default 'not_started'
    check (status in ('not_started', 'in_progress', 'on_hold', 'completed', 'cancelled')),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists vendor_projects_vendor_idx on vendor_projects(vendor_id);
create index if not exists vendor_projects_customer_idx on vendor_projects(customer_id);

create table if not exists vp_parts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references vendor_projects(id) on delete cascade,
  sl_no int not null,
  description text not null,
  part_no text not null default '',
  qty numeric(12,2) not null,
  unit text not null default 'Nos',
  delivered_qty numeric(12,2) not null default 0
);
create index if not exists vp_parts_project_idx on vp_parts(project_id);

create table if not exists vp_notes (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references vendor_projects(id) on delete cascade,
  noted_on date not null,
  text text not null,
  created_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists vp_notes_project_idx on vp_notes(project_id);

create table if not exists vp_files (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references vendor_projects(id) on delete cascade,
  name text not null,
  path text not null unique,
  size bigint not null default 0,
  content_type text not null default 'application/octet-stream',
  uploaded_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists vp_files_project_idx on vp_files(project_id);

alter table vendor_projects enable row level security;
alter table vp_parts enable row level security;
alter table vp_notes enable row level security;
alter table vp_files enable row level security;

-- Designs (CAD, drawings, zips) can be large: 50 MB each.
insert into storage.buckets (id, name, public, file_size_limit)
values ('vendor-project-files', 'vendor-project-files', false, 52428800)
on conflict (id) do nothing;
