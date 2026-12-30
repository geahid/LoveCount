-- LoveHub security + alive-features upgrade
--
-- Apply AFTER the frontend that calls the `unlock` Edge Function is deployed.
-- The browser no longer trusts a client-side PIN check and no longer uses the
-- anon role for app data. Instead, the unlock function verifies the PIN on the
-- server (against the service-role-only `app_secrets` table) and returns a
-- Supabase session whose JWT carries user_metadata { room, who }.
--
-- Required secret rows (insert with the service role / SQL editor, never in
-- frontend code):
--   insert into public.app_secrets(k, v) values ('LOVE_PIN', '...') on conflict (k) do update set v = excluded.v;
--   insert into public.app_secrets(k, v) values ('VAPID_PRIVATE_JWK', '...') on conflict (k) do update set v = excluded.v;

create extension if not exists pgcrypto;

-- ── server-only secrets (Edge Functions read these with the service role) ──
create table if not exists public.app_secrets (
  k text primary key,
  v text not null
);
alter table public.app_secrets enable row level security;
revoke all on public.app_secrets from anon, authenticated;
grant all on public.app_secrets to service_role;
-- Intentionally no anon/authenticated policies: service role bypasses RLS.

-- ── feature columns ─────────────────────────────────────────────────────────
alter table public.items add column if not exists thumb text;
alter table public.items add column if not exists updated_at timestamptz not null default now();
alter table public.presence add column if not exists seen_at timestamptz;
alter table public.rooms add column if not exists avatar_him text;
alter table public.rooms add column if not exists avatar_her text;

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists items_touch on public.items;
create trigger items_touch
before update on public.items
for each row execute function public.touch_updated_at();

create index if not exists items_room_updated_idx on public.items (room_code, updated_at desc, created_at desc);
create index if not exists items_room_created_id_idx on public.items (room_code, created_at desc, id desc);

-- ── Web Push subscriptions (one row per device/browser install) ────────────
create table if not exists public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  room_code text not null references public.rooms(code) on delete cascade,
  who text not null check (who in ('him', 'her')),
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
alter table public.subscriptions enable row level security;
create index if not exists subscriptions_room_who_idx on public.subscriptions (room_code, who);

-- ── authenticated, room-scoped access only ─────────────────────────────────
-- The old policies below granted the publishable/anon key full access. They
-- are removed here because the shipped client now always carries a session
-- token issued by the unlock Edge Function.
drop policy if exists "lovecount anon all" on public.rooms;
drop policy if exists "lovecount anon all" on public.items;
drop policy if exists "lovecount anon all" on public.moods;
drop policy if exists "lovecount anon all" on public.pings;
drop policy if exists "lovecount anon all" on public.plans;
drop policy if exists "lovecount anon all" on public.presence;
drop policy if exists "lovecount anon all" on public.subscriptions;

drop policy if exists "lovehub auth all" on public.rooms;
drop policy if exists "lovehub auth all" on public.items;
drop policy if exists "lovehub auth all" on public.moods;
drop policy if exists "lovehub auth all" on public.pings;
drop policy if exists "lovehub auth all" on public.plans;
drop policy if exists "lovehub auth all" on public.presence;
drop policy if exists "lovehub auth all" on public.subscriptions;

create policy "lovehub auth all" on public.rooms
  for all to authenticated
  using ((auth.jwt() -> 'user_metadata' ->> 'room') = code)
  with check ((auth.jwt() -> 'user_metadata' ->> 'room') = code);

create policy "lovehub auth all" on public.items
  for all to authenticated
  using ((auth.jwt() -> 'user_metadata' ->> 'room') = room_code)
  with check ((auth.jwt() -> 'user_metadata' ->> 'room') = room_code);

create policy "lovehub auth all" on public.moods
  for all to authenticated
  using ((auth.jwt() -> 'user_metadata' ->> 'room') = room_code)
  with check ((auth.jwt() -> 'user_metadata' ->> 'room') = room_code);

create policy "lovehub auth all" on public.pings
  for all to authenticated
  using ((auth.jwt() -> 'user_metadata' ->> 'room') = room_code)
  with check ((auth.jwt() -> 'user_metadata' ->> 'room') = room_code);

create policy "lovehub auth all" on public.plans
  for all to authenticated
  using ((auth.jwt() -> 'user_metadata' ->> 'room') = room_code)
  with check ((auth.jwt() -> 'user_metadata' ->> 'room') = room_code);

create policy "lovehub auth all" on public.presence
  for all to authenticated
  using ((auth.jwt() -> 'user_metadata' ->> 'room') = room_code)
  with check ((auth.jwt() -> 'user_metadata' ->> 'room') = room_code);

create policy "lovehub auth all" on public.subscriptions
  for all to authenticated
  using ((auth.jwt() -> 'user_metadata' ->> 'room') = room_code)
  with check ((auth.jwt() -> 'user_metadata' ->> 'room') = room_code);

-- ── private media bucket ───────────────────────────────────────────────────
-- Items store storage paths (e.g. "<room>/<uuid>.jpg"); the app requests
-- short-lived signed URLs. Old public URLs in existing rows are still parsed
-- by the client and converted to signed URLs.
update storage.buckets set public = false where id = 'lovecount-media';

drop policy if exists "lovecount media anon all" on storage.objects;
drop policy if exists "lovehub media auth all" on storage.objects;
create policy "lovehub media auth all" on storage.objects
  for all to authenticated
  using (
    bucket_id = 'lovecount-media'
    and (storage.foldername(name))[1] = (auth.jwt() -> 'user_metadata' ->> 'room')
  )
  with check (
    bucket_id = 'lovecount-media'
    and (storage.foldername(name))[1] = (auth.jwt() -> 'user_metadata' ->> 'room')
  );
