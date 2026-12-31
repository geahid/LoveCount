# Project skills

These skills are **adapted for Babiii** from
[mattpocock/skills](https://github.com/mattpocock/skills) by Matt Pocock —
small, composable agent workflows ("Skills For Real Engineers"), MIT
licensed. The originals assume a TypeScript repo with a ticket tracker and
sub-agents; these versions keep the disciplines and re-point every mechanism
(example commands, seams, release steps) at this repo's reality: vanilla-JS
PWA in `public/`, `npm test` contract tests, jsdom harnesses, branch → PR →
merge → Vercel production deploy verified by live `sw.js` cache name.

Installed skills:

| Skill | Use when |
|---|---|
| `ask-matt` | Not sure which skill/flow fits — the router |
| `grill-with-docs` | Ambiguous feature/design — interview first, update docs as you go |
| `prototype` | "What should this look like?" — throwaway concept images / harness before building |
| `research` | A fact from outside the repo decides the approach |
| `tdd` | Building or fixing behavior test-first, at agreed seams |
| `diagnosing-bugs` | Something is broken/slow/flaky — loop first, theory second |
| `fixing-layout` | Anything overlapping/clipped/squashed/misaligned, fixed bars covering content, or responsive breaks — cascade-first diagnosis, both-theme twins, screenshot gate |
| `code-review` | Reviewing a branch/PR against standards and the request |
| `codebase-design` | Deciding where a seam/module boundary belongs |
| `domain-modeling` | Sharpening terms (`GLOSSARY.md`) or recording an ADR |
| `implement` | Building a change end-to-end through this repo's release flow |
| `pr` | Shaping the pull request |
| `retro` | After a release — turn mistakes into checks |
| `handoff` | Compacting a session for the next agent |

Deliberately not installed: ticket-graph skills (`to-spec`, `to-tickets`,
`triage`, `wayfinder`) and TypeScript-specific ones — this repo's work is
conversation-spec'd and PR-driven (see `docs/agents/issue-tracker.md`).
