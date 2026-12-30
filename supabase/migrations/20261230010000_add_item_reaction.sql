-- ❤️ reactions on items (stored as JSON text: {"him":"❤️","her":"😆"})
alter table public.items add column if not exists reaction text;
