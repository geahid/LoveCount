---
name: domain-modeling
description: Build and sharpen this project's domain model. Use when discussing terminology, writing or editing GLOSSARY.md, or recording or editing an ADR in docs/adr/.
---

# Domain Modeling

Actively build the model as you design — challenge terms, stress-test edge
cases, write things down the moment they crystallise. Merely *reading*
`GLOSSARY.md` for vocabulary is a habit every skill should have; this skill
is for when you're *changing* the model.

## Layout (single context — one couple app)

```
/GLOSSARY.md            ← canonical terms, devoid of implementation detail
/docs/adr/NNNN-*.md     ← hard-to-reverse decisions, numbered in order
```

Create files lazily: glossary exists (seeded with Room, Who, Item, Ghost,
Monthsary, Chapter, Outbox, …); ADRs exist for the push architecture and the
public media bucket. Add, don't reorganize, without asking.

## During a session

- **Challenge against the glossary**: user term conflicts with `GLOSSARY.md`
  → call it out immediately and resolve which meaning wins.
- **Sharpen fuzzy language**: propose the precise canonical term ("you said
  'post' — Item, or Chat message specifically?"). Offer candidates; don't
  silently re-define.
- **Qualify generic nouns**: *Action* ambiguous here → **Message Action**.
  The glossary's existing terms (Item, Ghost, Chapter) are the qualified
  vocabulary — reuse them in code names, test names, and PR prose.
- **Scenario-test boundaries**: invent the edge case (February monthsary,
  offline outbox flush, scheduled letter due while phone is off) and force
  the definitions to answer it.
- **Cross-reference code**: when the user states how something works, check
  the code agrees. Contradiction → surface it; the code or the words get
  fixed, deliberately.
- **Update `GLOSSARY.md` inline** the moment a term resolves. Terms only —
  no implementation details, specs, or decision rationale (that's ADRs).

## ADRs — sparingly

Offer/write an ADR only when **all three** hold: hard to reverse,
surprising without context, and the result of a real trade-off. Format:
title, status line, Context / Decision / Consequences (see
`docs/adr/0001-*` for the shape). Supersede by writing a new ADR that
references the old — never rewrite history.
