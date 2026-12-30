---
name: code-review
description: "Review the changes since a fixed point (commit, branch, tag, or merge-base) along two axes: Standards (does it follow this repo's documented contracts?) and Spec (does it match what the user asked for?). Use when reviewing a branch, a PR, or work in progress, or when the user asks to 'review since X'."
---

# Code Review — two axes, reported separately

A change can pass one axis and fail the other; merging the reports hides
exactly that. Report **Standards** and **Spec** separately, never reranked
into one verdict.

## Pin the fixed point

Use whatever the user supplied (`main`, a SHA, `HEAD~3`); if none, ask.
Verify it resolves (`git rev-parse`), the diff is non-empty
(`git diff --merge-base <fp>` plus untracked files), and list commits
(`git log <fp>..HEAD --oneline`). Fail here, not mid-review.

## Spec axis — "did we build what was asked?"

Sources, in order: the user's originating message/PR body, a concept image
the user picked (`ui-suggestions/`), a spec under `docs/`. Report:

1. Requirements asked for that are **missing or partial**
2. Behavior in the diff that **wasn't asked for** (scope creep)
3. Requirements that look done but are **implemented wrong**

Quote the source line for each finding. No spec found → say so and skip.

## Standards axis — "does it follow this repo's contracts?"

Check the diff against `AGENTS.md` ("Working rules") and `GLOSSARY.md`
terms. The checks that matter most here:

- Version trio moved together (`APP_VERSION`, SW cache, smoke pins)
- No emoji in `styles.css`; icons only via the `ic()` set; no native
  `confirm()`/`prompt()`; no glass/blur surfaces introduced
- New stored fields added to the `sbApi` whitelist (items/plans/moods) —
  and the read normalizer maps them back
- Ghost hygiene: new hidden/ghost item kinds excluded from chat, timeline,
  search, counts — and never leaked into push snippets
- Deterministic shared state by Manila day; nothing shared rides on
  `Math.random()` or device-local time
- Subscription/push code paths still verify against the VAPID pair
- Patch discipline respected (no half-applied edits; harness still green)

Plus the smell baseline as labelled judgement calls (never hard violations,
and documented repo standards override it): Mysterious Name, Duplicated
Code, Feature Envy, Data Clumps, Primitive Obsession, Repeated Switches,
Shotgun Surgery, Divergent Change, Speculative Generality, Message Chains,
Middle Man. In this monolith, expect Divergent Change (app.js) — flag only
when a hunk makes it materially worse, not for existing structure.

## Report

```
## Standards
<findings per file/hunk, hard violations vs judgement calls distinguished>

## Spec
<findings quoting the request, or "no spec available">

## Summary
Standards: N findings (worst: …) · Spec: M findings (worst: …)
```

One line per axis at the end. If sub-agents are available, run the axes in
parallel fresh contexts; otherwise run them as two separate passes and
resist merging conclusions between passes.
