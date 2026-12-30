# 0001 — Push notifications via a Supabase Edge Function

Status: accepted (mechanism in production since v1; reliability fixes in v57,
function v8)

## Context

Babiii must notify the partner's phone when the app is closed. The app is a
static PWA on Vercel with no always-on server; Vercel serverless can't hold
the VAPID private key safely client-side, and the legacy Express server isn't
in production.

## Decision

A single Supabase Edge Function, `notify`, does all Web Push work: it reads
the VAPID private JWK from the locked `app_secrets` table with the
service-role key, encrypts per RFC 8291 (aes128gcm), signs ES256 VAPID JWTs,
sends to the room's `subscriptions`, and prunes dead endpoints (404/410).
Senders call it right after posting; GitHub Actions calls it for monthsary /
monthsary-eve / plan reminders with server-side date guards.

## Consequences

- The VAPID key pair must stay byte-identical between `app.js` and the JWK;
  a mismatch silently kills all push (this bit us once — the client now
  verifies handed-out subscriptions via `liveSub()` and the function body is
  always refetched and re-verified after deploy, never trusted by version
  number alone).
- Scheduled (send-later) messages do **not** push when they come due — there
  is no server-side flip yet. Rivers of caution: any future scheduler must
  flip + push atomically or messages will silently appear without notify.
