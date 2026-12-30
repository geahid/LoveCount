# Retro log

Dated entries from post-release retros (see the `retro` skill). Each entry:
what happened → what check/standard now prevents it. Distilled rules live in
AGENTS.md and the skills; this log is the raw history.

## 2026-12-30 — v57 push outage + v58/v59 process friction

- **Corrupted Edge Function deploy reported ACTIVE (v57):** a hand-retyped
  `notify` deploy shipped a mangled signing line under a healthy-looking
  version number; every push threw silently. *Prevention:* always refetch
  function source after deploy and verify the critical lines (`diagnosing-
  bugs` loop 4); never trust version numbers. Function rewritten clean (v8)
  and diff-verified.
- **Outbox sends never notified:** queued offline sends flushed by
  `processOutbox` skipped the `notifyPush` call every direct send made.
  *Prevention:* new send paths are checked against all existing send paths
  in code review (Standards axis); stale subscriptions now self-repair via
  `liveSub()`.
- **Version-pin drift (v58):** smoke still asserted the old SW cache after
  the bump. *Prevention:* the trio rule in AGENTS.md + `tdd` skill; grep the
  old version string before finishing a bump.
- **Fresh checkout had no `node_modules`** → whole suite red for an
  environmental reason. *Prevention:* `npm ci` is step one in AGENTS.md
  "Commands".
- **`{"input": {...}}` connector wrapper** missed twice on Edge Function
  calls, and the SQL tool is `execute_query` (not `execute_sql`).
  *Prevention:* documented in AGENTS.md working rules.
- **`/tmp` wiped between sessions** twice, taking harnesses with it.
  *Prevention:* AGENTS.md warns harnesses are recreatable scratch; the
  `tdd` skill documents the jsdom harness pattern so it costs minutes,
  not rediscovery.
