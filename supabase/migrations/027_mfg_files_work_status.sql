-- Manufacturing job files: what each file is. "program" = the CNC program, "drawing" = the lathe drawing
-- (both uploaded from the job's material box), "other" = any other design / CAD file.
alter table mj_files add column if not exists kind text not null default 'other';
alter table mj_files drop constraint if exists mj_files_kind_check;
alter table mj_files add constraint mj_files_kind_check check (kind in ('program', 'drawing', 'other'));

-- The machinist's own word on a job: yet to start / in progress / completed (set from the job page or My work).
alter table machine_jobs add column if not exists work_status text not null default 'not_started';
alter table machine_jobs drop constraint if exists machine_jobs_work_status_check;
alter table machine_jobs add constraint machine_jobs_work_status_check check (work_status in ('not_started', 'in_progress', 'completed'));
update machine_jobs set work_status = 'completed' where status in ('completed', 'given_to_store') and work_status <> 'completed';

-- The department of the person who asked for the job, from their People record (shown instead of picking a team).
alter table machine_jobs add column if not exists requester_team text not null default '';
update machine_jobs j set requester_team = p.team
  from people p
  where j.requester_team = '' and lower(trim(p.name)) = lower(trim(j.requester_name)) and coalesce(p.team, '') <> '';
