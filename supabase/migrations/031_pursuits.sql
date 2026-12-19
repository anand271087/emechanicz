-- Pursuit (presales): customer enquiries walked through fixed steps from enquiry to won / lost.
-- Each enquiry keeps its requirement checklist answers and step progress as JSON, links to the quotation
-- it led to and, once won, to the customer PO. Follow-ups are dated notes with a next follow-up date;
-- requirement documents and concept drawings sit in the private "pursuit-files" bucket.
-- RLS on with no policies, like every table: all access goes through the backend.

create table if not exists pursuits (
  id uuid primary key default gen_random_uuid(),
  enq_no text not null unique,
  title text not null,
  customer_id uuid references customers(id) on delete set null,
  prospect_name text not null default '',
  contact_name text not null default '',
  contact_phone text not null default '',
  contact_email text not null default '',
  source text not null default 'email'
    check (source in ('email', 'phone', 'visit', 'tender', 'referral', 'repeat', 'other')),
  received_on date not null default current_date,
  quote_due_on date,
  owner_name text not null default '',
  est_value numeric(14,2),
  currency text not null default 'INR' check (currency in ('INR', 'USD')),
  description text not null default '',
  requirements jsonb not null default '[]',
  steps jsonb not null default '{}',
  status text not null default 'open' check (status in ('open', 'won', 'lost', 'dropped')),
  outcome_note text not null default '',
  closed_on date,
  quote_id uuid references quotes(id) on delete set null,
  customer_po_id uuid references customer_pos(id) on delete set null,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists pursuits_customer_idx on pursuits(customer_id);
create index if not exists pursuits_status_idx on pursuits(status);

create table if not exists pursuit_notes (
  id uuid primary key default gen_random_uuid(),
  pursuit_id uuid not null references pursuits(id) on delete cascade,
  noted_on date not null,
  text text not null,
  next_on date,
  author_name text not null default '',
  created_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists pursuit_notes_pursuit_idx on pursuit_notes(pursuit_id);

create table if not exists pursuit_files (
  id uuid primary key default gen_random_uuid(),
  pursuit_id uuid not null references pursuits(id) on delete cascade,
  kind text not null default 'requirement' check (kind in ('requirement', 'drawing', 'bom', 'other')),
  name text not null,
  path text not null unique,
  size bigint not null default 0,
  content_type text not null default 'application/octet-stream',
  uploaded_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists pursuit_files_pursuit_idx on pursuit_files(pursuit_id);

alter table pursuits enable row level security;
alter table pursuit_notes enable row level security;
alter table pursuit_files enable row level security;

-- Customer drawings, samples' photos, CAD and concept drawings: 50 MB each.
insert into storage.buckets (id, name, public, file_size_limit)
values ('pursuit-files', 'pursuit-files', false, 52428800)
on conflict (id) do nothing;

-- Questions asked when gathering requirements; admins can change them on the Pursuit page.
insert into app_settings (key, value) values ('pursuit_checklist', '[
  "Part / product to be tested (DUT) and its variants",
  "Tests to be done (functional, electrical, leak, dimensional…)",
  "Number of fixtures / stations",
  "Cycle time or output per shift",
  "Customer drawings, 3D models or samples received",
  "Operation: manual, semi-automatic or automatic",
  "Interfaces: PLC, software, barcode, data logging",
  "Standards and safety requirements",
  "Delivery expected by",
  "Budget indicated by the customer",
  "Installation, training and documents needed",
  "Decision maker and competitors"
]'::jsonb)
on conflict (key) do nothing;
