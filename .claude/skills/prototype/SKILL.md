---
name: prototype
description: Build a throwaway prototype to answer a design question. Use when the user wants to sanity-check whether a state model or logic feels right, or explore what a UI should look like — before implementation.
---

# Prototype

A prototype is **throwaway work that answers a question**. The question
decides the shape. Pick the branch from the user's words; if genuinely
ambiguous and the user is unreachable, default to the branch matching the
surrounding code and state the assumption.

## Branch 1: "What should this look like?" (UI) — the common case here

Generate concept images first; implement only after the user picks.

1. One image per distinct concept/screen — never a grid/collage of variants
   in one image. Keep a consistent style brief so concepts compare fairly
   (Babiii: warm cream `#FBF3E7`, pressed-flower scrapbook, rose `#EF3D7B`,
   clean readable minimal text, one phone screen, no device frame).
2. Save to `ui-suggestions/` with numbered names (`s1-...png`). These are
   scratch artifacts — **never commit them** (they're untracked on purpose).
3. Respect the image budget: big batches use plain generation, not
   option-picker calls; a "pick a direction" moment for a single screen uses
   the picker. If a generation fails, retry once next turn — budgets are
   per-turn.
4. Placeholder names/photos in concepts are fine; the build uses real data.
   Note anything in a concept that must *not* be built literally (fake
   call/video buttons, stock couple photos, wrong nav labels) in the
   implementation plan.
5. User picks by number/name → `implement` builds that direction, wiring
   real features (existing handlers, data fields) rather than mock chrome.

## Branch 2: "Does this logic/state feel right?"

A throwaway jsdom harness in `/tmp`: seed cache items, drive the real
functions, print/assert the resulting state after every action. Surface the
state — the output *is* the answer. No persistence; `/tmp` wipes between
sessions, which is a feature here.

## Rules for both branches

1. **Throwaway and clearly marked.** Concept images live in
   `ui-suggestions/`, harness code in `/tmp` — never in `public/`.
2. **Trivial to produce/run.** No polish, no error handling beyond runnable,
   no abstractions. Speed of learning beats quality.
3. **No persistence by default.** State in memory / seeded cache only.
4. **Capture the answer.** Fold the validated decision into the real build
   and state the verdict (question + answer) in the PR body. The prototype
   itself stays out of `main` — main keeps only the decision.
5. If the user asked for images **first**, show images before writing any
   implementation prose or code.
