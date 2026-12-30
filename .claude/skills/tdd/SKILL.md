---
name: tdd
description: Test-driven development adapted to this repo's seams. Use when building features or fixing bugs test-first, or when the user mentions "red-green-refactor" or wants tests.
---

# TDD at Babiii's seams

Red → green, one vertical slice at a time. Tests verify behavior through
public surfaces, never internals — and expected values come from an
independent source of truth (the user's words, a worked date example, the
spec — never recomputed the way the code computes it).

## The seams that exist here (agree the seam before writing the test)

1. **Shipped contracts** — `test/smoke.test.js` asserts on the shipped files'
   contents (version trio, banned patterns like signed URLs/native dialogs/
   emoji in CSS, required wiring like `syncChatRows`). Catches: regressions
   and contract drift. Misses: runtime behavior.
2. **Boot seam** — `test/boot.test.js` boots the real app in jsdom from cache
   or network and asserts the splash clears and Home renders. Catches:
   boot-path breakage, TDZ/eval-time errors. Misses: anything past Home.
3. **View-render seam** — a throwaway jsdom harness: seed `lh.cache.v1`,
   mock `fetch`, append `window.__t = { goView, state, ... }` hooks inside
   the same eval (strict mode!), drive views/clicks, assert DOM. Catches:
   render-path bugs in Chat/Timeline/panels. This is where most UI work is
   actually verified — write the asserting version first, then fix.
4. **Live verification seam** — after deploy, only the live `sw.js` cache
   name (and the real phone) count. A green preview or a merged PR is not
   evidence of anything shipped.

State which seam(s) a change will be tested at *before* writing tests, with
one line on what each catches and misses. No seam, no test — say so plainly
instead of writing a shallow one that gives false confidence.

## Anti-patterns (all seen in the wild here)

- **Implementation-coupled**: asserting on a private helper's internals or
  mocking deep inside app.js. Our modules are functions in one file; test at
  the DOM/contract surface instead.
- **Tautological**: deriving the expected monthsary date with the same
  `addMonthsStr` logic the code uses. Use literal known-good dates.
- **Mock drift**: a mocked Supabase response shaped nothing like the real
  REST rows (`from_who`, `media_type`, …). Mock from the real schema, and
  remember the `sbApi` normalizer maps fields — payloads must look like rows.
- **Horizontal slicing**: writing every assert first, then implementing.
  One tracer bullet: one failing assert/harness check → minimal code →
  repeat.
- **Version-pin amnesia**: bumping `APP_VERSION` but not the SW cache or the
  smoke pins (or vice-versa). The trio is one change; the smoke test now
  enforces it only if you keep the asserts updated together.

## Rules of the loop

- Red before green; only enough code to pass.
- One seam, one behavior, one minimal implementation per cycle.
- Refactoring belongs to review (`code-review`), not the red→green cycle —
  except extracting the seam a test needs, which is part of the slice.
- `npm test` must end green and `node --check` clean before anything is
  committed; view changes also need their harness green.
