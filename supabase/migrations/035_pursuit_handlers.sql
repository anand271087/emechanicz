-- Extra names offered under "Handled from ETS" on enquiries, besides the People list (admin-edited).
insert into app_settings (key, value) values ('pursuit_handlers', '["Ramya", "Yuvaraj", "Sam"]'::jsonb)
on conflict (key) do nothing;
