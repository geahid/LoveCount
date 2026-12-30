---
name: retro
description: After a release (especially one that went sideways), look back over the session and improve the agent environment — not the code. Turn mechanical mistakes into deterministic checks and judgement calls into documented standards. Use at the end of a ship, or when the user says "retro"/"what went wrong".
---

# Retro

The goal is that the *next* session starts from a better environment. Review
what actually happened in this session (commits, PRs, test runs, deploy
results), then classify each friction point:

- **Mechanical mistake** (forgot the version pin, wrong connector tool name,
  `{"input": ...}` wrapper missing, `/tmp` harness gone, Vercel quota) →
  make it a **deterministic check**: a smoke assert, a line in AGENTS.md
  "Working rules", or a step in the `implement` skill. Deterministic beats
  remembered.
- **Judgement call** (guessed a seam, over-scoped a fix, skipped the loop) →
  make it a **documented standard**: one sentence in the relevant skill or
  AGENTS.md that a future agent can follow without this session's context.
- **Environment gap** (missing `node_modules`, no browser, wiped scratch) →
  note the workaround where the next agent will look (AGENTS.md commands
  section), not in chat.

## Process

1. List what surprised you: failures, retries, wrong turns, things that
   only worked because someone remembered.
2. For each, apply the classification above and make the smallest edit that
   would have prevented it. Prefer asserts in `test/smoke.test.js` for
   anything checkable in the shipped files; prefer AGENTS.md/skill lines
   for workflow facts.
3. Append a dated entry to `docs/retro-log.md` (create lazily): what
   happened, what check/standard now prevents it. One short paragraph per
   incident. This log is the raw material; AGENTS.md/skills are the
   distilled rules — link, don't duplicate.
4. Ship the retro edits with the next regular change (or its own tiny PR if
   the lesson is urgent). Don't retro-fix the code in the same breath
   unless it's a live defect — that's a separate, diagnosed change.

## Seed entries (already paid for)

- v57: a corrupted Edge Function deploy reported ACTIVE — version numbers
  prove nothing; refetch source. → `diagnosing-bugs` loop 4, AGENTS.md.
- v57: offline-queued sends never notified (outbox path missed the
  `notifyPush` call). → review checklist: every send path must notify.
- v58: missing `node_modules` failed the whole suite; smoke still pinned
  the old SW version. → `npm ci` in AGENTS.md commands; trio rule in `tdd`.
- v59: `/tmp` harness wiped between sessions. → recreate-don't-trust in
  AGENTS.md working rules.
