# 0002 — Public media bucket with exact-path URLs

Status: accepted (supersedes the original signed-URL design, v38–v39)

## Context

Uploaded photos/videos live in Supabase Storage. The original design used a
private bucket with signed URLs minted client-side via
`createSignedUrl`-style endpoints. In practice this produced broken images:
signed URLs expired against cached `thumb`/`media` paths, the signing calls
blocked first render, and the watchdog had to paper over failures.

## Decision

The `lovecount-media` bucket is **public**, protected by a single
authenticated own-room policy for writes. The app builds public exact-path
URLs (`object/public/...`) and never calls a signing endpoint. A broken
image falls back to a placeholder tile (`.img-ph`), never a broken-image icon.

## Consequences

- Anyone who knows an exact storage path can view that file; the room code
  in every path is the practical capability. Acceptable for this app; do not
  "fix" it back to private without public-read — that was the actual bug.
- Media URLs are stable forever, so cached items and backups never rot.
  Signed URLs are retired client-side; if you see `object/sign` in app.js,
  it's a regression.
