---
name: ask-matt
description: Ask which skill or flow fits your situation. A router over the skills installed in this repo. Use when the user is unsure how to proceed, or at the start of any non-trivial task.
disable-model-invocation: true
---

# Ask Matt — Babiii router

Before recommending a step be skipped, read that skill's SKILL.md. The table
is orientation only.

## The main flow: idea → shipped

1. **Ambiguous idea?** → `grill-with-docs`: interview first (structured
   questions via the ask-user tool), facts looked up in code not asked,
   glossary/ADRs updated inline as terms resolve.
2. **Question needs eyes, not words?** ("What should this look like?") →
   `prototype`: concept images in `ui-suggestions/` or a throwaway jsdom
   harness. User picks → build the winner, discard the rest.
3. **Build it** → `implement` drives the repo release flow
   (branch → patch with count asserts → checks → PR → merge → deploy →
   verify live). Inside the build, behavior is driven test-first with
   `tdd` at the seams agreed there.
4. **Before merge** → `code-review` on two axes: Standards (AGENTS.md
   contracts) and Spec (what the user actually asked).
5. **Ship** → `pr` shapes the body; deployment is verified by the live
   `sw.js` cache name, nothing else.
6. **After shipping** → `retro`: convert surprises into a check (smoke
   assert, AGENTS.md rule) before the next build.

## On-ramps

- **Something's broken** → `diagnosing-bugs`. No theory until one command
  goes red on the exact symptom. This repo bit itself with theory-first
  debugging on the v57 push outage.
- **New term / naming friction / a decision future-you will question** →
  `domain-modeling` (updates `GLOSSARY.md`, offers an ADR sparingly).
- **Module boundary unclear** ("where does this logic live?") →
  `codebase-design` vocabulary, then `tdd`'s seam agreement.
- **Need a fact from outside** (a platform API, a Supabase/Vercel behavior)
  → `research` — primary sources, cited, before designing around it.
- **Session huge / switching context** → `handoff` (dated, redacted,
  suggests skills for the next agent).

Context hygiene: keep grill → prototype → build in one context window when
possible; handoff at phase boundaries instead of pushing on degraded.
