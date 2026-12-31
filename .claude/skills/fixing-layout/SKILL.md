---
name: fixing-layout
description: Layout repair discipline for Babiii's layered CSS — overlaps, clipping, squashed/misaligned elements, fixed bars covering content, responsive breaks at 320/390/768/desktop, day/evening theme twins. Use when the user reports anything overlapping, clipped, hidden behind the nav or + button, squeezed, off-screen, or "looks broken", or asks to redesign/debug layout in any view (home/chat/timeline/more/sheets/viewer/search/dialogs).
---

# Fixing Layout (Babiii)

Layout here is a *system*, not a skin: tokens → a 4,400-line layered
stylesheet (historical theme blocks, later + more-specific wins) →
components → fixed chrome. Fix root causes in that order. Never
patch a symptom and call it done — the user rejects that ("sameee").

## The satisfaction contract (learned the hard way)

- **"Same" means structure, not colour.** Re-skinning the same stacked
  boxes reads as no change. If the complaint is sameness, move things:
  landing view, nav order, card arrangement, list vs grid.
- **Redesigns are seen before they are built.** Generate concept
  images per screen (chat/home/timeline/more), get approval, then
  build. An unapproved full redesign shipped to prod was rejected
  wholesale once (v66) — never again.
- **Bugfixes ship direct; redesigns go through preview.** A wrong
  colour/size/overlap fix: repair → test → merge is fine. Anything
  structural: preview first, user screenshots, then ship.
- **jsdom cannot see layout.** Never claim visual verification from
  tests alone. End every visual fix with a precise screenshot ask
  ("Chat screen, scrolled so the last message is visible").

## Phase 1 — Locate the winning rule

The stylesheet is append-layered (base → v60s themes → v71 → v73
scrapbook → v76 motion → …). The rule that renders is the
**highest specificity, then latest** — an old `#view-home .x` rule
beats a newer plain `.x` anywhere. Before touching anything:

1. Grep *every* occurrence of the selector; note specificity,
   `!important`, and media-query context. Identify the actual winner.
2. Get the user's screenshot; classify the failure (below).
3. Check both themes: every `background`/`color` rule needs an
   evening twin (`html[data-theme="evening"] …`) or a token var.
   A day-only colour rule is an unfinished fix (v75 white-on-white).

## Phase 2 — Root-cause checklist (known traps in this repo)

- **Cascade ghosts:** legacy ID-scoped rules forcing white text,
  heights, or backgrounds onto components later restyled. Fix by
  out-scoping them (`#view-chat .ch2-name`), not by editing history.
- **flex-basis beats width:** `.avatar.av-him/.av-her` carries
  `flex:0 0 28px`. In any flex *row*, that basis overrides a later
  rule's `width` → tall squashed ovals. Every avatar in a flex row
  needs `flex:none` plus explicit width/height (chat head, hero,
  mood rows, More band, profile). Grep all `.avatar` contexts.
- **Fixed chrome eats scroll ends:** compute clearance, don't eyeball:
  navbar top ≈ `--nav-h + safe-area`; raised FAB top ≈ its bottom
  offset + height (~98px). Scroll views need
  `padding-bottom: calc(var(--nav-h) + env(safe-area-inset-bottom) + 52px)`.
  Chat is the exception (FAB hidden via `body.chat-on`; composer
  clearance is nav + safe + ~10px).
- **Stacked fixed bands intersect:** viewer bottom zone is layered —
  place (bottom ~14px) < filmstrip (~44px + its height) < caption.
  Derive each band's offset from the previous band's top; never let
  the caption sit under the strip (v77 bug).
- **Z-ladder:** navbar 20 < FAB 25 < sheets 41 < viewer 70 < dialogs
  120. Sheets cover the navbar by design; dialogs must clear the
  keyboard (`--kb`) + safe-area, not just the screen edge.
- **Viewport-fixed ≠ app-anchored:** the app column is 480px centred.
  `position:fixed` bars (jump-FAB, install prompt) detach on desktop —
  anchor them `absolute` inside `.app`/view or re-centre ≥560px.
- **Small-width squeezes (≤380px):** fixed-px rows overflow at 320
  (PIN pad 278px, greeting+streak, 148px ring in a banner). Wrap or
  shrink at `max-width:380px`; section headers wrap.
- **Clipped glyphs/text:** handwriting (Caveat) needs line-height
  ≥1.12 and `overflow:visible` (greeting). Long words/URLs need
  `overflow-wrap:anywhere` in bubbles, captions, titles. Rotated
  polaroids ≤1.2° and only where gaps absorb them — never rotate
  full-width rows or horizontal scroll strips.
- **Theme twins:** audit every new colour rule for its evening
  counterpart before writing it down as done.

## Phase 3 — Fix at the right layer

1. **Token first** (`:root` / evening vars) — one change, whole app.
2. **Append a versioned block** at the end of `styles.css`
   (`/* ═══ vNN … ═══ */`). Never edit historical blocks.
3. **Scope to win honestly:** `#view-home .x` beats legacy
   `#view-chat .y` only at equal-or-higher specificity; use
   `!important` only against an existing `!important`.
4. **Preserve contracts:** element IDs (homeDays, qotdText, chatSend…),
   `data-go/f/tag/open`, view names, FAB fan offsets. Prefer CSS-only;
   template moves only with wiring re-checked.
5. **Version bump trio together:** `APP_VERSION` in app.js,
   `babiii-vNN` in public/sw.js, and the two targeted asserts in
   `test/smoke.test.js`. Targeted replaces only — a blanket `v\d+`
   replace breaks unrelated asserts (`functions/v1/unlock`).
   `node --check public/app.js` must pass.

## Phase 4 — Verify matrix (all rows, or say which you couldn't)

- [ ] `npm test` green (boot jsdom covers both cache/network paths)
- [ ] Widths 320 / 390 / 768 / desktop: no horizontal overflow
      (page-level `overflow-x:clip` is a backstop, not the fix —
      intentional scrollers like tile strips are exempt)
- [ ] Scroll every view to the very end: last card/field/button
      clears navbar + FAB + safe-area
- [ ] Sheets (compose/search/settings), viewer, and a dialog:
      footer reachable, caption visible above the filmstrip,
      dialog clears keyboard
- [ ] Day **and** evening: text colour checked against its actual
      rendered background in both
- [ ] Live check after merge: production `sw.js` shows the new
      cache name before you report "shipped"

State plainly what tests proved vs what still needs the user's
phone screenshot. Ask for that screenshot with exact framing.

## Ship gates

- **Bugfix:** fix → test → commit → PR → merge → live-verify → report.
- **Redesign/structure:** concept images → user approval → build →
  preview → user screenshots → ship. Never merge unseen.
- Report in plain words: root cause in one sentence, then per-screen
  bullets of what moved. No "pixel-perfect" claims from jsdom.
