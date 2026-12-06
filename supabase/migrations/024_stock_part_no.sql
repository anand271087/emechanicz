-- Inventory: the maker's part number, kept apart from our item code (MEC-001, ELE-…, WIR-…).
alter table stock_items add column if not exists part_no text not null default '';
