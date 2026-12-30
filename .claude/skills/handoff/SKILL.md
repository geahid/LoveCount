---
name: handoff
description: Compact the current conversation into a handoff document for another agent to pick up. Use when context is large, work is switching sessions/agents, or the user says "handoff".
disable-model-invocation: true
---

# Handoff

Write a handoff document so a fresh agent can continue seamlessly. Save it to
the OS temp directory (`$TMPDIR`, else `/tmp`) — **not** the workspace,
unless the user explicitly wants it committed.

## Required structure

1. **Header**: date/time written, branch + base commit, live version
   (`sw.js` cache name last verified). State plainly: every claim was true
   when written but state may have moved — check branches/PRs/deploys
   before acting.
2. **Current state**: what's live, what's in flight, what's blocked. Link
   PRs/commits/deployments by URL or SHA; don't paste diffs.
3. **Key results**: exact contracts/limits that must survive (version
   numbers, IDs, file paths, counts) — terse, verbatim where it matters.
4. **Decisions & rejected paths**: what was tried and abandoned, and why —
   so the next agent doesn't re-walk dead ends. Reference ADRs/glossary
   instead of restating them.
5. **Next steps**: ordered, concrete, each with its acceptance test
   (e.g. "verify live `sw.js` shows `babiii-vNN`").
6. **Suggested skills**: which installed skills the next agent should run
   for the upcoming work (e.g. "start with `diagnosing-bugs` on the push
   report; the loop idea is seeded in its Phase 1").

## Rules

- **Redact everything sensitive**: PINs, tokens, keys, personal data beyond
  names already in the repo. Refer to secrets by where they live
  (`app_secrets.VAPID_PRIVATE_JWK`), never their values.
- Don't duplicate what's already captured well elsewhere (AGENTS.md,
  GLOSSARY.md, ADRs, PR bodies) — point at it.
- Tailor to the next session's focus if the user gave one ("next session
  will debug push") — lead with that thread, summarize the rest.
- Note environment traps that burned time here: wiped `/tmp`, connector
  wrapper shapes, quota limits, anything in `docs/retro-log.md` not yet
  distilled into AGENTS.md.
