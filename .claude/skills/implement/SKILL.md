---
name: implement
description: Build a change end-to-end through this repo's release flow — branch, patch, checks, PR, merge, production deploy, live verification. Use whenever the user says build/apply/do it, or a spec or concept pick is ready to implement.
---

# Implement — the Babiii release train

Every change ships the same way. No shortcuts around the gates; the gates
exist because each one has caught a real failure (see `retro`).

## Steps

1. **Confirm the starting point.** Work on the branch the session is on
   (Arena supplies it, branched from current `main`). `git status` clean
   except known-untracked scratch (`ui-suggestions/`, `logo-candidates/`).
   Grep every symbol you will touch — line numbers shift constantly.
2. **Patch with discipline.** Edits via a script (or precise replacements)
   that asserts `count() == 1` per anchor and writes only when all pass.
   Never `git checkout public/app.js` mid-patch. New CSS goes in an appended
   versioned block at the end of `styles.css`; no emoji in CSS, ever.
3. **Bump the version trio together**: `APP_VERSION` (app.js), SW cache
   `babiii-vNN` (sw.js), smoke asserts. Missing one = the release doesn't
   exist as far as phones are concerned.
4. **Gates, in order**: `node --check public/app.js public/sw.js` →
   `npm test` (needs `npm ci` on a fresh checkout) → jsdom harness driving
   the touched views with seeded data (see `tdd` seam 3). All green or stop.
   Behavior-first work follows the `tdd` skill's slice loop inside this.
5. **Commit & push the session branch.** Stage only intended files.
6. **PR**: shape it with the `pr` skill, `gh pr create`, then merge with
   `gh pr merge <number> --merge` as the last command in its chain.
   Merging auto-deploys only sometimes — never assume.
7. **Deploy production explicitly** via the Vercel connector
   `create_deployment` from `main` (params in AGENTS.md "Release flow").
   Free plan allows 100 deploys/day — if rejected for quota, batch and
   retry later rather than spamming; a fresh deploy from `main` (not an
   exact redeploy) is the reliable retry shape.
8. **Verify live — the only proof that counts**: wait ~45s, fetch
   `https://lovecount-one.vercel.app/sw.js?check=deploy<N>`, confirm the new
   cache name. If it's still old, the deploy didn't land; investigate
   deployment state, don't report success.
9. **Report to the user**: what shipped per surface, the live version
   proof, and any manual step only they can do (e.g. open the app once to
   pick up the SW, test a push on the real phone, check battery settings).

## Rules

- The session branch is fixed by the environment — never switch, create, or
  push other branches.
- If a gate fails, fix forward on the same branch; don't weaken a smoke
  assert to make it pass unless the assert itself is the bug (then say so
  in the PR).
- Edge Function or database changes are **not** part of this train by
  default: they deploy through their own connectors and are verified by
  refetching stored source / rows, never by version numbers.
