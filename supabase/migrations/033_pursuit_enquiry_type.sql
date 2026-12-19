-- What kind of work an enquiry is for, picked from a fixed list on the enquiry form.
alter table pursuits add column if not exists enquiry_type text not null default ''
  check (enquiry_type in ('', 'functional_fixture', 'toggle_fixture', 'ict_fixture', 'program_development',
                          'ate_with_program', 'custom_rack', 'buy_and_sell', 'rack_build', 'rework', 'other'));
