-- Customers: the Indian state / union territory they are in (region) and any number of contact people.
-- contact_person / email / phone stay as the main contact (the first in contacts), used on quotations.
alter table customers add column if not exists state text not null default '';
alter table customers add column if not exists contacts jsonb not null default '[]';
