---
name: pr
description: Shape the pull request for a change on this repo. Use whenever opening a PR (model-invoked: reach for it any time you write one).
---

# PR — shape the body for this repo

Title: `vNN: <imperative summary>` (e.g. "v59: radial quick-capture fan on
the + button"). The version in the title is the version being shipped —
it must match the trio bump.

Body template, in this order:

1. **What & why** — two or three sentences anchored in the user's request or
   concept pick (link/number it: "Suggestion #2 from the ui-suggestions
   concepts"). Quote `GLOSSARY.md` terms correctly.
2. **What changed, per surface** — bullets by screen/feature (Home / Chat /
   Timeline / More / server), only what a reviewer would look for. Call out
   anything deliberately *not* built from a concept (fake buttons, stock
   photos) and why.
3. **Evidence** — the gates actually run: `node --check`, `npm test` result,
   harness scenario (what was seeded/driven/asserted). If a gate couldn't
   run, say so here instead of omitting it.
4. **Release notes** — version trio bumped, deploy step (explicit Vercel
   production deploy from `main`), live `sw.js` verification result.
5. **Known limitations / follow-ups** — anything deferred, named plainly
   (e.g. "scheduled messages still don't push when due"). A limitation
   written down is a roadmap item; an unwritten one is a future bug report.

Rules:

- Evidence over adjectives: "harness drove Voice and Photo picks, zero
  console errors" beats "thoroughly tested".
- If the change came from a diagnosed bug, state the confirmed hypothesis
  (the `diagnosing-bugs` cleanup requirement lives here).
- Keep the body short enough to read on a phone. Details belong in code
  comments, ADRs, or linked notes — not PR prose.
- After merge, if live verification hasn't happened yet, the PR isn't done;
  finish it in the release report to the user (see `implement` step 8–9).
