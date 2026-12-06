-- Material requests: anyone asks for something to be bought (no approval step); each line goes straight
-- onto the "Items to be procured" list, showing who asked and for which project.
create table if not exists material_requests (
  id uuid primary key default gen_random_uuid(),
  requested_by uuid not null,
  requester_name text not null default '',
  person_id uuid references people(id) on delete set null,
  project_id uuid references projects(id) on delete set null,
  item text not null,
  specification text not null default '',
  qty numeric(12,2) not null check (qty > 0),
  unit text not null default 'Nos',
  needed_by date,
  urgent boolean not null default false,
  notes text not null default '',
  status text not null default 'to_procure' check (status in ('to_procure', 'ordered', 'received', 'cancelled')),
  status_note text not null default '',
  status_on date,
  handled_by uuid,
  po_id uuid references purchase_orders(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists material_requests_status_idx on material_requests (status, needed_by);
create index if not exists material_requests_by_idx on material_requests (requested_by, created_at desc);
create index if not exists material_requests_project_idx on material_requests (project_id);

alter table material_requests enable row level security;

-- Roles: admin-defined presets of modules (+ "can assign tasks") picked per team member in Settings.
insert into app_settings (key, value) values ('roles', '[
  {"name": "Sales", "modules": ["quotations", "customer_pos", "leave", "tasks"], "can_assign_tasks": false},
  {"name": "Purchase", "modules": ["purchase_orders", "subvendor_projects", "delivery_challans", "leave", "tasks"], "can_assign_tasks": false},
  {"name": "Engineer", "modules": ["projects", "leave", "tasks"], "can_assign_tasks": false},
  {"name": "Project manager", "modules": ["projects", "customer_pos", "subvendor_projects", "documents", "leave", "tasks", "dashboard"], "can_assign_tasks": true}
]') on conflict (key) do nothing;
