# LoveHub — full-stack couple app

LoveHub is an improved, full-stack version of the LoveCount idea: a private space for two people to grow and stay connected.

## Production (Vercel + Supabase) — live

The deployed app runs **frontend-only on Vercel** (`public/`, output directory `public`) and talks **directly to Supabase** (Postgres + Storage) from the browser using the project's publishable key with row-level security. No server process is needed in production — every push to `main` auto-deploys on Vercel.

- Supabase project: `lovecount` (`oxmuavutjjetdafgqowc`, `ap-southeast-1`)
- Schema: `supabase/migrations/` — `rooms`, `items`, `moods`, `pings`, `plans`, `presence`, `subscriptions` + private `lovecount-media` storage bucket. The `20261230030000` migration locks data to authenticated, room-scoped sessions and enables Seen receipts, push subscriptions, photo avatars and thumbnails.
- The passcode is verified by the Supabase `unlock` Edge Function (secret kept in the service-role-only `app_secrets` table); the browser receives a normal Supabase session and requests short-lived signed media URLs.
- Live sync on Vercel: 5-second incremental polling (only rows changed since the last sync, with periodic full-page reconciliation) + presence heartbeats (SSE needs a long-lived server). Older memories load in pages, chats/notes queue offline, and the last loaded state is cached on the phone for instant/offline opening.
- Media uploads go straight from the phone to Supabase Storage (bypasses Vercel's request-size limit)

## Run it locally

Against Supabase (default):

```bash
npx serve public   # or any static server
```

Or with the bundled Express backend (JSON-file database + SSE, no Supabase needed):

```bash
npm install
npm start
```

Then open `http://localhost:3000/?backend=local`. On phones, install it as a PWA from the browser after opening the app over HTTPS or localhost.

## What it includes

- **Private couple room, zero setup** — Geahid & Sheamir and together-since 05/10/2025 are built in: tap who you are and enter your passcode; it is checked server-side and you're in (remembered per phone; sign out in Profile to lock again).
- **Days together** — live day counter plus countdowns to the next monthsary and anniversary.
- **Timeline auto-arranged by milestone** — every message, photo, video, voice note and love note is grouped by monthsary/anniversary buckets based on the date it happened.
- **Chat + media** — send text messages, upload photos and videos, and record voice messages in the browser.
- **Grow together tools** — love notes, daily mood check-ins, “thinking of you” pings, and shared plans/goals.
- **Live sync + presence** — new items, moods, plans, pings, typing, online status and “Seen” receipts appear on both phones (Supabase polling in production; Server-Sent Events in local mode).
- **Feel-alive extras** — optional Web Push notifications when your partner writes/pings (More → Notifications), editable sent messages, long-press reactions/replies, couple profile photos, search across all memories, deep links to a moment (`#item=<id>`), and one-tap JSON export/diagnostics in Profile.

## Data & media storage

**Production (Supabase):** Postgres tables `rooms/items/moods/pings/plans/presence/subscriptions`, and the private `lovecount-media` bucket (`<roomCode>/<uuid>.<ext>`, plus `<roomCode>/thumbs/<uuid>.jpg`) for photos, videos, voice notes and avatars. Rows store storage paths; the app signs them before displaying.

**Local Express mode:** runtime data is created automatically:

- `data/db.json` — rooms, items, moods, pings and plans
- `data/media/<roomCode>/` — uploaded photos, videos and voice notes

## Backend modes

- **Supabase (default):** `public/app.js` translates its existing `/api/*` calls to Supabase PostgREST (`/rest/v1/...`) and Storage (`/storage/v1/object/lovecount-media/...`). The `unlock` Edge Function verifies the passcode server-side and issues the session used by RLS; the `notify` Edge Function sends Web Push using the VAPID key held in `app_secrets`. Never put the Supabase **secret/service-role** key or the passcode in frontend code.
- **Express local (`?backend=local`):** `server/index.js` serves the same `/api/*` routes backed by the JSON file DB, with SSE at `/api/stream?room=CODE&who=him|her`.
