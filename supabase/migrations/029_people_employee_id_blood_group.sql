-- People: the company's employee ID (e.g. ETS010113001) and blood group, from the HR employee list.
alter table people add column if not exists employee_code text not null default '';
alter table people add column if not exists blood_group text not null default '';
