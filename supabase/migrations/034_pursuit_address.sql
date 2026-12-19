-- The address and region (Indian state / union territory, or the country if outside India) the enquiry is for.
-- Both are filled from the customer and may be changed on the enquiry.
alter table pursuits add column if not exists address text not null default '';
alter table pursuits add column if not exists region text not null default '';
