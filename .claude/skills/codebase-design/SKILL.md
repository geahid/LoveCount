---
name: codebase-design
description: Shared vocabulary for module/seam design in this repo — module, interface, depth, seam, adapter, leverage, locality. Use when deciding where logic belongs, what a function's interface should expose, or where a test can observe behavior. Consulted by tdd and diagnosing-bugs, not usually run solo.
---

# Codebase Design — as it applies to a 5k-line app.js

The vocabulary (from "A Philosophy of Software Design" via the upstream
skill): a **module** is anything with an interface and an implementation; its
**interface** is everything a caller must know to use it correctly; **depth**
is leverage per unit of interface — deep modules hide a lot behind a small
surface. A **seam** is a place behavior can be observed/changed without
editing internals. An **adapter** translates at a seam. **Locality** is
change-safety from related code living together.

## Where the deep modules already are (use them, don't reinvent)

- **`sbApi` / `sbFetch` (the database seam)** — one normalizer translates
  app objects ↔ Supabase rows, field whitelists per table. Anything talking
  to Supabase goes through here; adding a column means touching the whitelist
  *and* the row normalizer, in the same module — that's the locality paying
  off. Direct `fetch(`${SUPABASE_URL}/rest/v1/...`)` outside it is a smell.
- **`elFrom(html)`** — builds DOM from template strings; the rendering
  interface for every view. Views emit HTML strings; they don't hand-build
  nodes (except the chat row reconciler, which is its own deep module).
- **`syncChatRows` reconciler** — owns chat scroll/anchor stability behind
  a tiny interface (`syncChatRows(scrollEl, items)`); renders patch rows in
  place instead of rebuilding. Touch its internals only for scroll bugs.
- **`ic()` icon set** — the only icon interface; a small fixed vocabulary.
  Need a new glyph? Add it inside `ic()` (or an inline SVG const like
  `PIN_SVG`) — never emoji, never per-call-site svg soup.
- **`lhDialog` / `lhConfirm` / `lhPrompt`** — the dialog seam. Native
  `confirm()`/`prompt()` are banned by contract test.
- **Media helpers** (`mediaUrlOf`, `sbStoragePut`, `rasterizeBoth`,
  `mediaPathOf`) — storage/upload depth: callers pass paths/blobs, never
  URLs or signed endpoints.
- **Push client helpers** (`notifyPush`, `subscribePush`, `ensurePushQuiet`,
  `liveSub`) — subscription lifecycle behind small calls; `kind` strings are
  the interface to the Edge Function. New notification kinds are added in
  *both* places or not at all.

## Design moves when adding features

- **Small interface, deep inside**: e.g. a feature needing date math exposes
  `nextPlanInfo()`-style facts, not raw timestamps for callers to re-derive.
- **Put the change where the knowledge is**: monthsary math lives with the
  other monthsary math (`monthsSince`, `addMonthsStr`) — a second
  copy-pasted monthsary calc in a view is a defect, however small.
- **Seams are promises**: if logic can only be tested by reaching inside a
  view render, that's a design smell — extract the decision into a named
  function with a testable interface (this is also what makes the
  `diagnosing-bugs` regression seam exist).
- **Adapters at the wire**: Supabase rows, Edge Function payloads, and the
  `lh.*` caption encodings are adapters. Keep encoding knowledge
  (`SCHED_MARK`, `POLL_VOTE_MARK`, …) in the module that owns the concept,
  exported as predicates (`isGhost`, `isSchedPending`) — callers ask "is
  this a ghost?", they never parse prefixes themselves.
- **Don't split the monolith casually**: `app.js` is one strict-mode file by
  design (no build step; SW caches it whole). Depth/seams inside the file
  give the leverage without module-system risk. Splitting is an ADR-grade
  decision, not a refactor drive-by.

## Smell quick-check before adding code

Repeated monthsary/date logic → reuse the existing function. A new
`startsWith('lh.')` check in a view → wrong seam, use the predicate. A new
fetch to Supabase → route through `sbApi`. A new icon → extend `ic()`.
If the honest answer is "this feature needs a new deep module", say so and
design its interface first (see `grill-with-docs` exit criteria).
