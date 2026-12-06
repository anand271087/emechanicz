-- Manufacturing: the grade or part number of the board / bar a job uses (picked with the material).
-- The mfg_materials setting entries also gain optional "grade" and "size" (JSON, no change needed there).
alter table machine_jobs add column if not exists grade text not null default '';
