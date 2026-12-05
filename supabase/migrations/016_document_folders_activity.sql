-- Document Studio: category folders for Standard Documents too, and an activity log of who uploaded,
-- opened, downloaded and deleted each file (kept after the file is deleted). RLS on, no policies.

alter table doc_folders add column if not exists area text not null default 'program'
  check (area in ('standard', 'program'));
alter table doc_folders drop constraint if exists doc_folders_name_key_key;
create unique index if not exists doc_folders_area_name_key on doc_folders(area, name_key);

-- Program files must sit in a folder; standard documents may (a category) or may not.
alter table documents drop constraint if exists documents_check;
alter table documents add constraint documents_folder_required check (area = 'standard' or folder_id is not null);

create table if not exists doc_activity (
  id uuid primary key default gen_random_uuid(),
  action text not null check (action in ('upload', 'view', 'download', 'delete')),
  document_id uuid references documents(id) on delete set null,
  document_name text not null,
  area text not null,
  folder_id uuid references doc_folders(id) on delete set null,
  folder_name text not null default '',
  user_id uuid,
  user_email text not null default '',
  at timestamptz not null default now()
);
create index if not exists doc_activity_at_idx on doc_activity(at desc);
create index if not exists doc_activity_document_idx on doc_activity(document_id);
create index if not exists doc_activity_folder_idx on doc_activity(folder_id);

alter table doc_activity enable row level security;

-- Uploads made before the log existed, so the history starts complete.
insert into doc_activity (action, document_id, document_name, area, folder_id, folder_name, user_id, user_email, at)
select 'upload', d.id, d.name, d.area, d.folder_id, coalesce(f.name, ''), d.uploaded_by, d.uploaded_by_email, d.created_at
from documents d left join doc_folders f on f.id = d.folder_id
where not exists (select 1 from doc_activity a where a.document_id = d.id and a.action = 'upload');
