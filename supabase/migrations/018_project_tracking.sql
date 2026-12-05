-- Project tracking: customer jobs with their products, stages (each with sub-steps, dates and the people on it).
create table if not exists projects (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  customer_id uuid references customers(id) on delete set null,
  customer_po_id uuid references customer_pos(id) on delete set null,
  customer_po_no text not null default '',
  po_date date,
  amount numeric(14,2),
  currency text not null default 'INR' check (currency in ('INR', 'USD')),
  project_type text not null default 'new' check (project_type in ('new', 'reusable', 'service', 'buy_and_sell', 'other')),
  status text not null default 'not_started'
    check (status in ('not_started', 'in_progress', 'on_hold', 'completed', 'cancelled')),
  start_on date,
  due_on date,
  completed_on date,
  remarks text not null default '',
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists projects_customer_idx on projects (customer_id);
create index if not exists projects_customer_po_idx on projects (customer_po_id);

-- The products (PO lines) the project delivers.
create table if not exists project_items (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  sl_no int not null,
  description text not null,
  qty numeric(12,2),
  unit text not null default 'Nos',
  delivered_qty numeric(12,2) not null default 0
);
create index if not exists project_items_project_idx on project_items (project_id);

-- Each project's own copy of the stages (from the project_stages setting), so editing the template doesn't
-- change running projects. steps: [{"name": "2D Drawing", "done": true, "note": ""}].
create table if not exists project_stages (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  sl_no int not null,
  name text not null,
  status text not null default 'not_started' check (status in ('not_started', 'in_progress', 'done', 'skipped')),
  start_on date,
  end_on date,
  done_on date,
  steps jsonb not null default '[]',
  notes text not null default ''
);
create index if not exists project_stages_project_idx on project_stages (project_id);

-- Who works on a stage, and when (defaults to the stage's dates).
create table if not exists project_assignments (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  stage_id uuid not null references project_stages(id) on delete cascade,
  person_id uuid not null references people(id) on delete cascade,
  start_on date,
  end_on date,
  unique (stage_id, person_id)
);
create index if not exists project_assignments_person_idx on project_assignments (person_id);
create index if not exists project_assignments_project_idx on project_assignments (project_id);

alter table projects enable row level security;
alter table project_items enable row level security;
alter table project_stages enable row level security;
alter table project_assignments enable row level security;

insert into app_settings (key, value) values ('project_stages', '[
  {"name": "Stress analysis", "steps": []},
  {"name": "Procurement", "steps": []},
  {"name": "Design", "steps": ["Concept", "2D drawing", "3D drawing", "CNC"]},
  {"name": "CNC activity", "steps": ["Main board", "Top plate", "Moving plate", "Stud plate"]},
  {"name": "Casing box", "steps": []},
  {"name": "Assembly", "steps": ["Mechanical frame", "Hardware integration", "Moving parts alignment", "Quality checks"]},
  {"name": "Wiring", "steps": ["Cable routing design", "Component wiring", "Cable termination", "Continuity testing"]},
  {"name": "Validation", "steps": ["QC reports attachment"]},
  {"name": "Documentation", "steps": ["Continuity report", "QC report", "Invoice", "DC"]},
  {"name": "Shipment", "steps": ["Packing", "Porter"]}
]') on conflict (key) do nothing;
