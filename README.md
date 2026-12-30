# LoveHub — full-stack couple app

LoveHub is an improved, full-stack version of the LoveCount idea: a private space for two people to grow and stay connected.

## Production (Vercel + Supabase) — live

The deployed app runs **frontend-only on Vercel** (`public/`, output directory `public`) and talks **directly to Supabase** (Postgres + Storage) from the browser using the project's publishable key with row-level security. No server process is needed in production — every push to `main` auto-deploys on Vercel.

- Supabase project: `lovecount` (`oxmuavutjjetdafgqowc`, `ap-southeast-1`)
- Schema: `supabase/migrations/20261230000000_create_lovecount_schema.sql` — tables `rooms`, `items`, `moods`, `pings`, `plans`, `presence` + public `lovecount-media` storage bucket
- Live sync on Vercel: 5-second polling + presence heartbeats (SSE needs a long-lived server)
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

- **Private couple room, zero setup** — Geahid & Sheamir and together-since 05/10/2025 are built in: tap who you are, enter passcode `1005`, and you're in (remembered per phone; sign out in Profile to lock again).
- **Days together** — live day counter plus countdowns to the next monthsary and anniversary.
- **Timeline auto-arranged by milestone** — every message, photo, video, voice note and love note is grouped by monthsary/anniversary buckets based on the date it happened.
- **Chat + media** — send text messages, upload photos and videos, and record voice messages in the browser.
- **Grow together tools** — love notes, daily mood check-ins, “thinking of you” pings, and shared plans/goals.
- **Live sync + presence** — new items, moods, plans, pings and online status appear on both phones (Supabase polling in production; Server-Sent Events in local mode).

## Data & media storage

**Production (Supabase):** Postgres tables `rooms/items/moods/pings/plans/presence`, and the `lovecount-media` bucket (`<roomCode>/<uuid>.<ext>`) for photos, videos and voice notes.

**Local Express mode:** runtime data is created automatically:

- `data/db.json` — rooms, items, moods, pings and plans
- `data/media/<roomCode>/` — uploaded photos, videos and voice notes

## Backend modes

- **Supabase (default):** `public/app.js` translates its existing `/api/*` calls to Supabase PostgREST (`/rest/v1/...`) and Storage (`/storage/v1/object/lovecount-media/...`). The room code is the couple's shared secret; RLS policies allow the publishable key for the couple's own data access. Never put the Supabase **secret/service-role** key in frontend code.
- **Express local (`?backend=local`):** `server/index.js` serves the same `/api/*` routes backed by the JSON file DB, with SSE at `/api/stream?room=CODE&who=him|her`.
