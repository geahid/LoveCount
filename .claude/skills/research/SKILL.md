---
name: research
description: Investigate a question against primary sources before designing around it. Use when an external fact (platform API behavior, Supabase/Vercel semantics, browser quirk) decides the approach, or when the user asks you to look something up.
---

# Research

Spin up a focused investigation and return **findings with sources**, not a
vibe. Use when: building on an unfamiliar API, a platform limit matters
(Vercel deploy quotas, Web Push TTL/Urgency, Supabase RLS/storage behavior),
or the user hands you a link/repo to evaluate.

## Process

1. **State the question** in one sentence, and what decision it gates
   ("Does `create_deployment` from `main` redeploy production, or do I need
   a new deployment id per release?").
2. **Primary sources first**: official docs, the source repo itself, API
   responses via the proper connector/CLI. For a linked repo (like
   mattpocock/skills), clone it shallow and read the actual files — READMEs
   summarize; source decides. Blogs/search snippets are leads, not evidence.
3. **Verify empirically when possible**: a connector call, `gh` query, or a
   tiny harness beats three articles. Note the exact command/query used so
   the finding is reproducible.
4. **Redact** secrets from anything you quote; describe key *shapes* (which
   fields matched), never values.
5. **Report**: answer first, then evidence (source links/citations +
   command outputs), then the implication for this repo ("so: use X, avoid
   Y"). Mark confidence honestly — "docs say" vs "verified live" are
   different strengths; in this repo only live surfaces (production `sw.js`,
   connector-fetched function source, real rows) count as verified.

## Output rules

- Findings land where they'll be reused: an ADR (`docs/adr/`) if it's a
  decision, a line in AGENTS.md or a skill if it's a trap, the PR body if
  it's one-change context.
- If sources disagree, say so and pick the more authoritative one, naming
  the dissent. Don't average contradictions into mush.
