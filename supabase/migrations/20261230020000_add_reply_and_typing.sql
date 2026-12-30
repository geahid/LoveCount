-- ↩️ reply quotes on items (JSON: {"id":..,"from":..,"text":..}) + ⌨️ typing flag on presence
alter table public.items add column if not exists reply text;
alter table public.presence add column if not exists typing boolean default false;
