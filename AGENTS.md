# Babiii (LoveCount) — agent guide

A private couples PWA: count days together, chat, share photos/videos/voice
notes, moods, question of the day, plans — everything auto-arranges by
monthsary & anniversary on a timeline. Live at https://lovecount-one.vercel.app/

## Stack & layout

- **Production = `public/`** served by Vercel (project `lovecount`). Vanilla JS,
  no build step (`vercel.json`, build/install are `true`). Root-level
  `index.html`/`sw.js`/`icon-*.png` and `server/` are legacy Express-era files —
  do not edit them for production changes.
- `public/app.js` (~5k lines, strict mode) — the whole app. `public/styles.css`
  — all styles (append a versioned block at the end for new features).
  `public/index.html` — shell + PIN lock + boot splash. `public/sw.js` —
  service worker (cache name `babiii-vNN` **is** the shipped version).
- Data: Supabase project `oxmuavutjjetdafgqowc` (ap-southeast-1), REST via
  `sbFetch`/`sbApi` in app.js. Media in the **public** bucket `lovecount-media`
  (public exact-path URLs; signed URLs retired — never reintroduce).
- Push: `notify` Edge Function (v8, `verify_jwt:false`) reads the VAPID private
  JWK from the locked `app_secrets` table and sends Web Push to `subscriptions`.
  Client push key must match that JWK exactly; `liveSub()` repairs stale subs.
- Legacy local server: `server/index.js` (Express+Multer) — only used by tests.

## Commands

- `npm ci` once per fresh checkout (`node_modules` is not committed)
- `npm test` — `test/smoke.test.js` (shipped-contract asserts) +
  `test/boot.test.js` (jsdom boot). Needs `node_modules`.
- `node --check public/app.js public/sw.js` — syntax gate after every patch

## Working rules (hard-won — do not regress)

- **Version bump every release**: `APP_VERSION` in app.js, `CACHE` in sw.js,
  and the matching asserts in `test/smoke.test.js` — all three, every time.
- **Patch discipline**: grep symbols before patching (line numbers shift).
  Patch scripts assert `count() == 1` per replacement and write only at the
  end; never `git checkout public/app.js` mid-patch.
- `/tmp` **wipes between sessions** — harnesses/patch scripts must be recreated.
- No browser in the sandbox: verification is jsdom harness + live `sw.js`
  fetch. App is `'use strict'` — jsdom `window.eval` scopes declarations;
  append `window.__t = {...}` hooks inside the same eval to drive views.
- Stylesheet must stay **emoji-free** (use inline SVG icons via `ic()`; only
  keys in the `ic()` set exist). No native `confirm()`/`prompt()` — use
  `lhDialog`/`lhConfirm`/`lhPrompt`. No frosted/blur glass surfaces.
- `sbApi` whitelists POST/PATCH fields per table — adding a column means
  updating the whitelist or it silently drops (plans learned this with `at`).
- **Ghost pattern**: hidden notes (`lh.*` captions: polls, votes, customs,
  sealed letters, pending `lh.sched::`, games) must stay out of chat/timeline/
  search/home counts via `isGhost`/`isSchedPending` — except chat polls,
  which show in chat only. Push snippets must never leak ghosts/letters.
- Shared daily state must be **deterministic by Manila day** (QOTD, games):
  never `Math.random()` for anything both phones must agree on.
- Keyboard: `--kb` CSS var + `kbPollBurst()` polling — Android Chrome needs
  both; don't "simplify" one away.
- Push: monthsary reminders go through GitHub Actions → `notify` date guard.
  Do **not** add pg_cron. Known limitation: scheduled (send-later) messages do
  not push when they come due (needs a server-side flip+push).
- Connector gotcha: `get_edge_function`/`update_edge_function` need a
  `{"input": {...}}` wrapper. Supabase SQL tool is `execute_query`.

## Release flow (every change)

1. Branch from `main` (Arena supplies the branch). Stage only intended files —
   never `ui-suggestions/`, `logo-candidates/`, or `design-samples/`.
2. `node --check` + `npm test` + jsdom harness for view changes.
3. Commit, push branch, `gh pr create`, `gh pr merge <n> --merge`.
4. Deploy production via Vercel connector `create_deployment`
   (`git_source: {ref: "main", repoId: 1177911003, type: "github"}`,
   project `prj_lkCO8akMbcQE5HRZYziLgKawAWV2`, team
   `team_53uLeuUfcNCgVmWk8TFYrBA4`, target `production`).
   Free plan = 100 deploys/day; batch changes into fewer merges.
5. Wait ~45s, then verify live: fetch
   `https://lovecount-one.vercel.app/sw.js?check=deploy<N>` and confirm the
   cache name. **Only the live cache name proves a release.** A green preview
   proves nothing.

## Agent skills

Project skills live in `.claude/skills/` (adapted from
[mattpocock/skills](https://github.com/mattpocock/skills), MIT — see
`.claude/skills/README.md`). Read `GLOSSARY.md` for domain terms and check
`docs/adr/` before changing an area they cover. Not sure which skill fits?
Start with `.claude/skills/ask-matt/SKILL.md`.
