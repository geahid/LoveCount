-- LoveHub v26: favorites.
-- A single couple-level star on any item (photo, video, voice, message, note).
-- Applied to the live project when v26 shipped; kept here as the record.
alter table public.items add column if not exists fav boolean not null default false;
create index if not exists items_room_fav_idx on public.items (room_code, fav) where fav;
