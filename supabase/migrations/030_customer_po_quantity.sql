-- 030: quantity on customer POs (total units ordered; the lines stay in the description).
alter table customer_pos add column if not exists quantity numeric(14,2);
