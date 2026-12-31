# Babiii — Design System

A private scrapbook for two people (Geahid & Sheamir): a couples PWA
(`public/`, vanilla HTML/CSS/JS, no build step) styled as a paper
scrapbook — taped polaroids, tinted paper cards, stitched stickers —
in a **rich mixed palette** (never purple-only).

## Design dials (TasteSkill)

Set for this brief — a playful consumer mobile app, not a dashboard:

| Dial | Value | Meaning in practice |
|---|---|---|
| DESIGN_VARIANCE | 8 | Asymmetric collage layouts, varied card treatments, rotated polaroids; avoid uniform centered stacks |
| MOTION_INTENSITY | 6 | Springy presses, staggered view enters, shine sweeps; no scroll-jacking or parallax |
| VISUAL_DENSITY | 4 | Airy: one dominant subject per screen, generous whitespace, mobile-first |

## Colour tokens

Semantic CSS variables on `:root` (day) and `html[data-theme="evening"]`.
Never hard-code hex in components — use tokens.

| Token | Day | Evening | Role |
|---|---|---|---|
| --bg | #f6f0e2 | #1e1730 | porcelain paper desk / deep plum desk |
| --card | #fffdf8 | #2b2140 | paper card |
| --ink | #33253f | #f2e9ff | primary text (≥4.5:1 on --bg) |
| --ink-2 | #5c4a6b | #d8c9f5 | secondary text |
| --muted | #79618c | #ab93c9 | captions (≥4.5:1) |
| --line / --line-2 | #eadfc6 / #d9c49c | #3d2f57 / #5a4375 | borders, dashed stitching |
| --grape | #6d28d9 | — | brand anchor, primary actions |
| --berry | #c2255c | #f27aa5 (as --pink) | accents, hearts, tape |
| --teal / --honey / --sage / --sky / --coral | #0f766e / #b45309 / #4d7c59 / #2f6db3 / #d94f3d | lighter jewel twins | per-section tints: plans=sky, ring=butter/honey, questions=lilac/berry, stats=mint/peach |
| --me gradient | grape → berry | same | own chat notes, FAB, primary buttons |
| --them | #fff6dd | #3a2f1c | partner notes (butter paper) |

Evening is a **deep plum desk with jewel papers**, not an inverted day
theme: tinted cards get their own dark recipes.

## Typography

Google Fonts (already loaded in `index.html`):

- **Outfit** — body/UI text, 16px base, line-height 1.5.
- **Cormorant Garamond** — display serif: big names, day counts,
  section titles, italic questions. Numbers use tabular figures.
- **Caveat** — handwriting: greeting name, captions, streaks, tape
  labels, empty states. Never for body copy or controls.

One subject dominates each screen; labels stay plain words.

## Motion (Design Motion Principles)

Weighting for a mobile consumer app: **Jakub (polish) primary, Emil
(frequency gate) secondary, Jhey (playful) for delighters only.**

- **Frequency gate first:** view switches and rare moments (monthsary,
  streaks) may animate expressively; frequent actions (sending,
  typing) get fast/subtle or no motion; keyboard-initiated never.
- **Enter recipe:** opacity + translateY (300–500ms). Blur is reserved
  for *images* revealing — never on text (blur-everywhere is slop).
- **Custom easing, never bare `ease`:**
  `--ease-out: cubic-bezier(.16,1,.3,1)` (entering),
  `--ease-smooth: cubic-bezier(.25,.1,.25,1)` (state changes),
  `--ease-spring: cubic-bezier(.34,1.4,.64,1)` (presses, sheets).
- **Durations:** presses 150ms; entrances 280–420ms; nothing critical
  over 500ms.
- **Press physics:** `:active` scale(.97) on buttons/chips/tiles —
  press, don't hover-grow. Hover lift is selective (More tiles only).
- **Animate transform / opacity / filter only.** Never width/height/top.
- **Stagger sparingly:** one deliberate stagger per view (Home sections
  on view-enter), never on every list.
- **No pulsing indicators** except the single brand moment (Ping button).
- **Reduced motion is mandatory:** a global
  `@media (prefers-reduced-motion: reduce)` guard sends every animation
  straight to its end state; JS mirrors this with `reducedMotion()`.

## Components

- **Taped paper cards** — white/tinted paper, 1.5px `--line-2` border,
  soft layered shadow, washi-tape strip (`::before`, colour via
  `--tape`) on hero cards, ring banner, QOTD, polaroids, sheets.
- **Polaroids** — white frame, Caveat caption, ≤1.2° rotation, tape;
  journal-list rows on Timeline (photo left, caption right).
- **Sticker controls** — thick white border + dashed stitch outline
  (FAB, PIN keys, badges): die-cut sticker language.
- **Chips** — paper pills, ≥40px tall; active = filled plum/berry.
- **Loading** — shimmer behind media (space reserved, no layout shift),
  blur-in image reveal, three-orb typing indicator ("thinking orbs").
- **Charts** — mini bar chart in the monthly recap (Evil Charts style:
  rounded bars, grow-from-baseline, staggered).

## Accessibility checklist (UI-UX Pro Max)

- Text contrast ≥ 4.5:1 on its actual background (check evening twins).
- `:focus-visible` ring (2px berry) on every interactive element.
- Touch targets ≥ 40px (44px for primary actions).
- SVG icons only — no emoji as icons (app chrome uses the `ic()` set).
- No horizontal scroll (`overflow-x: clip` on html).
- `cursor: pointer` on all buttons; disabled buttons dimmed + inert.
- Respect `prefers-reduced-motion` in CSS *and* JS (see Motion above).

## Anti-patterns we avoid (TasteSkill / motion anti-checklist)

Generic uniform card stacks · purple-blue gradient defaults · centered
hero + three-equal-cards · badges/glow decoration · hover-scale on
everything · stagger on every list · pulsing status dots · blur on
text entrances · bare `ease` timing · animating layout properties ·
white text placed on light surfaces by layered theme overrides
(verify every new surface in **both** themes — see v75 chat-header fix).

## Layout & breakpoints

- App column is capped at 480px and centred (`--app` in styles.css);
  desktop keeps the phone column on the paper desk.
- **Nav clearance:** scroll views pad the bottom by
  `nav-h + safe-area + 52px` so the pill navbar *and* the raised
  centre FAB never cover the last card. Chat is the exception
  (FAB hidden there; composer sits `nav-h + safe + 10px`).
- **Stacking:** navbar z20 < FAB 25 < sheets 41 < viewer 70 <
  dialogs 120. Sheets cover the navbar by design.
- **Viewer:** place label at the very bottom, filmstrip above it,
  caption above the filmstrip — never overlapping.
- **≤380px:** greeting/streak row wraps, ring shrinks to 84px,
  PIN keys 68px, chat avatars 38px, jump-FAB 52px, radial fan scales.
- **≥768px:** dialogs centre; viewport-fixed bars (install prompt)
  re-centre to the app column instead of stretching full-width.
- Long words/URLs wrap anywhere in bubbles, captions, questions and
  titles; no horizontal page scroll at any width (`overflow-x: clip`).
