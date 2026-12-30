# LoveHub — full-stack couple app

LoveHub is an improved, full-stack version of the LoveCount idea: a private space for two people to grow and stay connected.

## Run it

```bash
npm install
npm start
```

Then open `http://localhost:3000` on the server machine. On phones, install it as a PWA from the browser after opening the app over HTTPS or localhost.

## What it includes

- **Private couple room** — create a room code or join your partner's; choose him/her, add both names and your start date.
- **Days together** — live day counter plus countdowns to the next monthsary and anniversary.
- **Timeline auto-arranged by milestone** — every message, photo, video, voice note and love note is grouped by monthsary/anniversary buckets based on the date it happened.
- **Chat + media** — send text messages, upload photos and videos, and record voice messages in the browser.
- **Grow together tools** — love notes, daily mood check-ins, “thinking of you” pings, and shared plans/goals.
- **Live sync + presence** — Server-Sent Events broadcast new items, moods, plans, pings and online status to both phones instantly.

## Data & media storage

Runtime data is created automatically:

- `data/db.json` — rooms, items, moods, pings and plans
- `data/media/<roomCode>/` — uploaded photos, videos and voice notes

Back up the `data/` folder to preserve the couple's history. For production hosting, use a Node server with a persistent disk (for example a VPS, Render, Railway or Fly.io). A purely serverless host would need the JSON file/media layer swapped for a database + object storage.

## API overview

- `POST/GET /api/room` — create/join/fetch a couple room
- `GET/POST/DELETE /api/items` — unified messages/photos/videos/voice/notes
- `POST /api/upload` — multipart media upload (images, videos, audio; 80 MB max)
- `GET/POST /api/moods`, `GET/POST /api/pings`, `GET/POST/PUT/DELETE /api/plans`
- `GET /api/stream?room=CODE&who=him|her` — live SSE stream + presence
