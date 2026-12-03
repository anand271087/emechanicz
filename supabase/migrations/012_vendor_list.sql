-- Vendor list: what each vendor specialises in, and where they are (city / area), shown and edited in the
-- Vendor list table. Credit terms stay in payment_terms (Advance, 30 days, 45 days, 60 days, 90 days, or other text).

alter table vendors add column if not exists specialisation text not null default '';
alter table vendors add column if not exists location text not null default '';

-- Vendors imported earlier kept "Supplies: …" in notes; move it to the new column.
update vendors
   set specialisation = trim(substring(notes from '^Supplies: ([^\n]*)')),
       notes = trim(regexp_replace(notes, '^Supplies: [^\n]*\n?', ''))
 where specialisation = '' and notes like 'Supplies: %';
