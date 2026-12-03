-- Document Studio: reference documents in two areas.
--   standard: Emechanicz standard documents (Word or PDF), one shared list.
--   program:  program files, in one folder per customer, any file type.
-- Files live in the private "documents" storage bucket. RLS on with no policies: all access goes through the backend.

create table if not exists doc_folders (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references customers(id) on delete set null,
  name text not null,
  name_key text not null unique,
  notes text not null default '',
  created_by uuid,
  created_at timestamptz not null default now()
);

create table if not exists documents (
  id uuid primary key default gen_random_uuid(),
  area text not null check (area in ('standard', 'program')),
  folder_id uuid references doc_folders(id) on delete cascade,
  name text not null,
  path text not null unique,
  size bigint not null default 0,
  content_type text not null default 'application/octet-stream',
  description text not null default '',
  uploaded_by uuid,
  uploaded_by_email text not null default '',
  created_at timestamptz not null default now(),
  check ((area = 'program') = (folder_id is not null))
);
create index if not exists documents_area_idx on documents(area);
create index if not exists documents_folder_idx on documents(folder_id);

alter table doc_folders enable row level security;
alter table documents enable row level security;

insert into storage.buckets (id, name, public, file_size_limit)
values ('documents', 'documents', false, 52428800)
on conflict (id) do nothing;
