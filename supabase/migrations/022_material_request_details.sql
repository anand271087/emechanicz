-- Material requests, more detail: the customer and project (picked or typed), one line saying what is needed,
-- and per line a serial number, part no / make, size, grade, a web link and datasheet files.
alter table material_requests add column if not exists batch_id uuid;
alter table material_requests add column if not exists line_no int not null default 1;
alter table material_requests add column if not exists summary text not null default '';
alter table material_requests add column if not exists customer_id uuid references customers(id) on delete set null;
alter table material_requests add column if not exists project_name text not null default '';
alter table material_requests add column if not exists part_no text not null default '';
alter table material_requests add column if not exists size text not null default '';
alter table material_requests add column if not exists grade text not null default '';
alter table material_requests add column if not exists link text not null default '';
create index if not exists material_requests_batch_idx on material_requests (batch_id, line_no);

-- Datasheets attached to a requested line, in the private "material-request-files" bucket.
create table if not exists mr_files (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references material_requests(id) on delete cascade,
  name text not null,
  path text not null,
  size bigint not null default 0,
  content_type text not null default 'application/octet-stream',
  uploaded_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists mr_files_request_idx on mr_files (request_id);

alter table mr_files enable row level security;

insert into storage.buckets (id, name, public, file_size_limit)
values ('material-request-files', 'material-request-files', false, 26214400)
on conflict (id) do nothing;
