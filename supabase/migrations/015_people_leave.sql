-- People (staff records: contact, DOB, emergency contact, joining date, team; optionally linked to a login)
-- and leave requests (from–to, type, approval by an admin). Yearly allowances per type are the
-- "leave_settings" app setting. RLS on with no policies, like every table: all access goes through the backend.

create table if not exists people (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  team text not null default '',
  designation text not null default '',
  phone text not null default '',
  email text not null default '',
  address text not null default '',
  dob date,
  emergency_contact text not null default '',
  joining_date date,
  user_id uuid unique,                       -- the person's login (auth.users id), if they have one
  active boolean not null default true,
  notes text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists leave_requests (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references people(id) on delete cascade,
  leave_type text not null check (leave_type in ('family_emergency', 'sick', 'casual', 'others')),
  from_date date not null,
  to_date date not null,
  days numeric(5,1) not null,
  reason text not null default '',
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  requested_by uuid,
  decided_by uuid,
  decided_at timestamptz,
  decision_note text not null default '',
  created_at timestamptz not null default now(),
  check (to_date >= from_date)
);
create index if not exists leave_requests_person_idx on leave_requests(person_id);
create index if not exists leave_requests_dates_idx on leave_requests(from_date, to_date);

alter table people enable row level security;
alter table leave_requests enable row level security;

insert into app_settings (key, value) values
 ('leave_settings', '{"allowance": {"family_emergency": 3, "sick": 6, "casual": 12, "others": null},
                      "notice_days": 2, "weekly_off": [6]}')
on conflict (key) do nothing;
