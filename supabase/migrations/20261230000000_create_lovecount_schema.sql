-- LoveCount / LoveHub schema (dedicated Supabase project "lovecount")
-- Frontend talks to Supabase directly (publishable key + RLS).
-- The room `code` is the couple's shared secret, same model as the original app.

create extension if not exists pgcrypto;

create table if not exists public.rooms (
  code        text primary key,
  start       date,
  name_him    text,
  name_her    text,
  created_by  text check (created_by in ('him', 'her')),
  created_at  timestamptz not null default now()
);

create table if not exists public.items (
  id          uuid primary key default gen_random_uuid(),
  room_code   text not null references public.rooms(code) on delete cascade,
  type        text not null check (type in ('message', 'photo', 'video', 'voice', 'note')),
  from_who    text not null check (from_who in ('him', 'her')),
  text        text not null default '',
  caption     text not null default '',
  media       text,
  media_type  text,
  mime        text,
  duration    integer,
  happened_on date not null default current_date,
  created_at  timestamptz not null default now()
);

create table if not exists public.moods (
  id        uuid primary key default gen_random_uuid(),
  room_code text not null references public.rooms(code) on delete cascade,
  who       text not null check (who in ('him', 'her')),
  emoji     text not null default '',
  note      text not null default '',
  at        timestamptz not null default now()
);

create table if not exists public.pings (
  id        uuid primary key default gen_random_uuid(),
  room_code text not null references public.rooms(code) on delete cascade,
  from_who  text not null check (from_who in ('him', 'her')),
  at        timestamptz not null default now()
);

create table if not exists public.plans (
  id        uuid primary key default gen_random_uuid(),
  room_code text not null references public.rooms(code) on delete cascade,
  kind      text not null default 'date',
  title     text not null default '',
  note      text not null default '',
  by_who    text check (by_who in ('him', 'her')),
  done      boolean not null default false,
  at        timestamptz not null default now()
);

create table if not exists public.presence (
  room_code text not null references public.rooms(code) on delete cascade,
  who       text not null check (who in ('him', 'her')),
  last_seen timestamptz not null default now(),
  primary key (room_code, who)
);

create index if not exists items_room_created_idx on public.items (room_code, created_at desc);
create index if not exists moods_room_at_idx     on public.moods (room_code, at desc);
create index if not exists pings_room_at_idx     on public.pings (room_code, at desc);
create index if not exists plans_room_at_idx     on public.plans (room_code, at desc);

-- RLS: browser (anon/publishable key) may read/write; room code is the shared secret.
alter table public.rooms    enable row level security;
alter table public.items    enable row level security;
alter table public.moods    enable row level security;
alter table public.pings    enable row level security;
alter table public.plans    enable row level security;
alter table public.presence enable row level security;

drop policy if exists "lovecount anon all" on public.rooms;
drop policy if exists "lovecount anon all" on public.items;
drop policy if exists "lovecount anon all" on public.moods;
drop policy if exists "lovecount anon all" on public.pings;
drop policy if exists "lovecount anon all" on public.plans;
drop policy if exists "lovecount anon all" on public.presence;

create policy "lovecount anon all" on public.rooms
  for all to anon, authenticated using (true) with check (true);
create policy "lovecount anon all" on public.items
  for all to anon, authenticated using (true) with check (true);
create policy "lovecount anon all" on public.moods
  for all to anon, authenticated using (true) with check (true);
create policy "lovecount anon all" on public.pings
  for all to anon, authenticated using (true) with check (true);
create policy "lovecount anon all" on public.plans
  for all to anon, authenticated using (true) with check (true);
create policy "lovecount anon all" on public.presence
  for all to anon, authenticated using (true) with check (true);

-- Media bucket for photos / videos / voice notes (public read so phones can render them).
insert into storage.buckets (id, name, public)
values ('lovecount-media', 'lovecount-media', true)
on conflict (id) do update set public = true;

drop policy if exists "lovecount media anon all" on storage.objects;
create policy "lovecount media anon all" on storage.objects
  for all to anon, authenticated
  using (bucket_id = 'lovecount-media')
  with check (bucket_id = 'lovecount-media');
