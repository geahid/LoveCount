# Domain docs — how agents should read them

Single-context layout (one couple app, one domain):

- **`GLOSSARY.md`** (repo root) — canonical domain language. Read it before
  naming anything (features, functions, tests, PR titles). It contains terms
  only — no implementation details, no specs, no scratch notes.
- **`docs/adr/`** — Architecture Decision Records, one per decision, named
  `NNNN-short-title.md`. Read ADRs in the area you're touching before
  proposing a change that contradicts them; if you believe one is wrong,
  say so explicitly and supersede it with a new ADR rather than editing
  history.

Consumer rules:

- Challenge fuzzy or conflicting terms against the glossary during design
  conversations (the `domain-modeling` skill).
- Create glossary entries lazily, the moment a term is resolved — inline,
  not batched.
- Offer an ADR only when the decision is hard to reverse, surprising without
  context, and the result of a real trade-off.
