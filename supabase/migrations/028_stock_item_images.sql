-- Inventory: photos of stock items (parts). Each upload is kept in the private "stock-item-images" bucket with a small
-- JPEG thumbnail made by the backend for the list; the first photo (oldest) is the one shown on the list.
create table if not exists stock_item_images (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references stock_items (id) on delete cascade,
  name text not null,
  path text not null,
  thumb_path text not null,
  size integer not null default 0,
  content_type text not null default 'image/jpeg',
  uploaded_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists stock_item_images_item_idx on stock_item_images (item_id);

alter table stock_item_images enable row level security;

-- Photos from a phone camera: 10 MB each.
insert into storage.buckets (id, name, public, file_size_limit)
values ('stock-item-images', 'stock-item-images', false, 10485760)
on conflict (id) do nothing;
