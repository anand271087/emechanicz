-- A document from the customer can be several kinds at once (e.g. requirement + drawing);
-- `kind` stays the first one picked. `kind_note` says what it is when "Other" is picked.
alter table pursuit_files add column if not exists kinds text[] not null default '{}';
alter table pursuit_files add column if not exists kind_note text not null default '';
