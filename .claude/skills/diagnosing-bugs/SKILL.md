---
name: diagnosing-bugs
description: Diagnosis loop for hard bugs and performance regressions. Use when the user says "diagnose"/"debug this", or reports something broken, throwing, failing, or slow.
---

# Diagnosing Bugs

A discipline for hard bugs. Skip phases only when explicitly justified.
Read `GLOSSARY.md` for the mental model and check `docs/adr/` for the area
you're touching first.

## Redact first

Anything you show (logs, payloads, captured artifacts) must have secrets
redacted to `<REDACTED>`: service-role keys, tokens, PINs. Build loops against
env vars / Supabase connector so credentials never enter the transcript.

## Phase 1: Build a feedback loop — this is the skill

Spend disproportionate effort here. A tight pass/fail signal that goes red on
*this* bug makes the rest mechanical; without one, you're guessing.

Loops that work in this repo, roughly in order:

1. **Failing contract** — a smoke assert (`test/smoke.test.js`) or a boot
   test (`test/boot.test.js`) that goes red first.
2. **jsdom harness** — boot `public/app.js` in jsdom with seeded localStorage
   cache + mocked `fetch`, drive the view (`goView`, clicks), assert DOM.
   Remember: strict-mode eval scopes declarations — append
   `window.__t = {...}` hooks inside the same eval. `/tmp` wipes between
   sessions; expect to recreate the harness.
3. **Live-surface check** — fetch the production surface the bug lives on:
   `sw.js` cache name, `index.html` — a deployment or SW-update bug is only
   real once the live bytes say so.
4. **Connector queries** — Supabase `execute_query` for data-shaped bugs
   (subscription rows, secrets presence — never print secret values, only
   derived facts like key-coordinate matches); refetch Edge Function source
   with `get_edge_function` `{"input": {...}}` instead of trusting version
   numbers (v57 push died exactly this way).
5. **Curl/HTTP** against the local Express server (`npm run dev`) for
   server-path bugs — production is browser→Supabase direct, so most bugs
   won't reproduce here; distrust this loop for prod-only paths.

Tighten the loop: faster (seconds), sharper (asserts the *user's exact
symptom*, not "didn't crash"), deterministic (pin dates, seed items).

When you genuinely cannot build a loop, stop: list what you tried and ask
the user for environment access, a redacted artifact (screenshot/recording
with timestamps), or permission to add temporary instrumentation. Do not
hypothesise without a loop.

Done when one named command already ran, goes red on this bug, is
deterministic, fast, and agent-runnable.

## Phase 2: Reproduce + minimise

Confirm the failure is the user's symptom (not a nearby one), reproducible,
and captured verbatim. Then shrink the repro one element at a time,
re-running after each cut, until every remaining element is load-bearing.

## Phase 3: Hypothesise

3–5 ranked, falsifiable hypotheses ("If X, then changing Y makes it
disappear"). Show the ranked list to the user before testing — they often
know what's already ruled out. Proceed with your ranking if they're AFK.

## Phase 4: Instrument

One variable at a time, mapped to a prediction. Prefer assertions in the
harness over logs; tag any temporary debug log `[DEBUG-xxxx]` so cleanup is
one grep. For performance, measure first (timings in the harness), bisect
second — logs usually lie.

## Phase 5: Fix + regression test

Regression test before the fix, at a correct seam (see `tdd`): one that
exercises the real bug pattern at the real call site. If no correct seam
exists, that *is* a finding — note it; it usually means the area needs a
seam before it can be locked down. Watch red → fix → green, then re-run the
original Phase 1 loop un-minimised.

## Phase 6: Cleanup

- Original repro green; regression test in place (or missing seam documented)
- All `[DEBUG-...]` instrumentation removed
- Throwaway harness/prototype deleted or clearly marked
- The correct hypothesis stated in the PR/commit body — the next debugger
  (likely you, in a wiped-`/tmp` future) will thank you
