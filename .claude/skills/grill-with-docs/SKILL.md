---
name: grill-with-docs
description: A relentless interview to sharpen a plan or design, which also creates docs (glossary terms and ADRs) as we go. Use before building anything ambiguous — new screens, data-model changes, workflow changes.
disable-model-invocation: true
---

# Grill With Docs

Interview the user until the plan is sharp, and write down what crystallises
as you go. This runs on two primitives: **grilling** (the interview) and
**domain-modeling** (keeping `GLOSSARY.md` and ADRs honest).

## Grilling rules

- Ask **structured questions with options** (the ask-user tool) — at most a
  few at a time, each with a recommended default the user can accept in one
  tap. Free-text answers are for anything prebuilt options can't express.
- One question at a time on the critical path; batch only independent ones.
- **Facts are looked up, not asked.** Anything answerable from the repo,
  the database shape, or a primary source: go read it (grep, connector,
  fetch) and bring the answer back. Reserve questions for preferences,
  trade-offs, and domain facts only the user knows (e.g. "does the monthsary
  count from May 10 even in short months?").
- Challenge fuzzy terms against `GLOSSARY.md` the moment they conflict:
  "The glossary defines a *ghost* as hidden-from-story; you seem to mean
  'deleted'. Which is it?"
- Stress-test with concrete scenarios: invent the edge case (short month,
  offline send, partner mid-typing) and force the boundary to be named.
- Don't block forever: if the user is AFK, proceed on the recommended
  defaults and list them at the top of the resulting plan/PR description.

## Docs rules (domain-modeling, inline — never batched)

- Term resolved → update `GLOSSARY.md` immediately. Terms only; no
  implementation details, no spec text.
- Decision made that is hard to reverse + surprising without context + a
  real trade-off → offer an ADR in `docs/adr/` (next number). If any of the
  three is missing, skip it.
- Cross-check claims against code as you grill; where words and code
  disagree, surface the contradiction instead of silently picking one.

## Exit criteria

You may start building (`implement`) when you can state, in the user's own
vocabulary from the glossary: what changes, for which who(s), the edge cases
decided, and what is explicitly **not** changing. If you can't, keep grilling.
