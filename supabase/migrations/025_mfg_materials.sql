-- Manufacturing: the board / raw material and its size in millimetres, and the list of materials to pick from.
-- shape: plate (board, sheet, block: length x width x thickness) or rod (bar, tube: diameter x length).
alter table machine_jobs add column if not exists shape text not null default '' check (shape in ('', 'plate', 'rod'));
alter table machine_jobs add column if not exists length_mm numeric(10,2) check (length_mm > 0);
alter table machine_jobs add column if not exists width_mm numeric(10,2) check (width_mm > 0);
alter table machine_jobs add column if not exists thickness_mm numeric(10,2) check (thickness_mm > 0);
alter table machine_jobs add column if not exists dia_mm numeric(10,2) check (dia_mm > 0);

-- Starting list; managers edit it on the CNC / Lathe pages.
insert into app_settings (key, value) values ('mfg_materials', '[
  {"name": "Aluminium 6061 plate", "shape": "plate"},
  {"name": "Aluminium 6061 rod", "shape": "rod"},
  {"name": "Mild steel (MS) plate", "shape": "plate"},
  {"name": "Mild steel (MS) rod", "shape": "rod"},
  {"name": "EN8 rod", "shape": "rod"},
  {"name": "SS304 plate", "shape": "plate"},
  {"name": "SS304 rod", "shape": "rod"},
  {"name": "Bakelite board", "shape": "plate"},
  {"name": "FR4 board", "shape": "plate"},
  {"name": "Acrylic sheet", "shape": "plate"},
  {"name": "Delrin (POM) rod", "shape": "rod"},
  {"name": "Nylon rod", "shape": "rod"}
]') on conflict (key) do nothing;
