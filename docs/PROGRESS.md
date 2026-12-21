# ShipWeekend — Progress

Resume rule: on "continue", read docs/PLAN.md, this file, docs/DECISIONS.md, docs/BLOCKED.md
and `git log`, then pick up at "In progress" / "Next". Do not redo merged work.

How work is done: an orchestrator session plans, delegates, reviews and verifies. All
building is done by subagents on branches. Nothing is merged into `main` unless lint,
type-check, the full test suite and the production build pass on the branch, and they are
re-run on `main` after the merge.

Database: Homebrew PostgreSQL 16 on localhost:5432 is running. Databases
`shipweekend_dev` and `shipweekend_test` exist (empty at the start).

## Status

| # | Feature | State | Branch | Merged commit |
|---|---|---|---|---|
| 1 | Setup, CI, sign-in, layout, design tokens (+ full schema, test setup) | **merged** | feat/01-foundation | caafc83 |
| 2 | Profile + public profile | in progress | feat/02-profile | — |
| 3 | GitHub experience gate | in progress | feat/03-gate | — |
| 4 | Post / edit / close idea | in progress | feat/04-ideas | — |
| 5 | Browse, filter, paginate ideas | in progress | feat/04-ideas | — |
| 6 | Join requests + team-limit race test | not started | — | — |
| 7 | Team page | not started | — | — |
| 8 | Demo submission | not started | — | — |
| 9 | Gallery + shipped projects on profiles | not started | — | — |
| 10 | Participation + reliability score | not started | — | — |
| 11 | Seed, README, a11y/responsive, full-flow Playwright, secret scan | not started | — | — |

## Definition of done (from the original brief, "ShipWeekend build prompts.pdf")

- [ ] All 11 features built and committed, one or more commits per feature.
- [ ] Lint, type-check, unit tests and Playwright tests all pass, and the production
      build succeeds. Final command output pasted into this file.
- [ ] Test sign-in path for local development and Playwright only, disabled in production.
- [ ] Seed script: users who pass and fail the gate, ideas at every stage, a full team,
      a shipped demo.
- [ ] README: setup from a fresh clone, environment variables, how to run tests,
      architecture diagram, key trade-offs with the rejected option for each.
- [ ] docs/SETUP_FOR_HUMAN.md lists exactly what the owner must do in the morning.
- [ ] docs/INTERVIEW_NOTES.md: per feature, main design decisions, alternatives rejected,
      likely interview questions with answers.
- [ ] A search of the repo and git history finds no secrets.
- [ ] Race test: many simultaneous accepts on real PostgreSQL, team never exceeds 4,
      a role slot never gets two members, run 20 times in a loop.
- [ ] Full-flow Playwright test (sign in, post idea, request to join, accept, start team,
      submit demo, see it in the gallery) at phone and desktop widths.
- [ ] This file ends with an honest report: what works, what is untested, what is in
      BLOCKED.md.

Other requirements from the brief that reviews must check: all input validated with Zod;
every permission enforced on the server; loading, empty and error states; keyboard use,
focus states, labels, contrast; GitHub fields and OAuth scopes recorded in DECISIONS.md;
reliability formula that resists two friends voting each other up, documented in
DECISIONS.md; nothing from the "do not build" list (webhooks, matching, live updates,
chat, video, code editor, payments). Docker is not installed on this machine, so
PostgreSQL is the local Homebrew server rather than Docker Compose.

## Planned waves (after foundation is merged)

Parallel only where files do not overlap; the whole schema lands in the foundation so no
later wave needs a migration. Any schema change found necessary later is done alone.

- Wave A (3 parallel): 2 profile · 3 gate · 4+5 ideas (post/edit/close + browse)
- Wave B (3 parallel): 6 join requests + race test · 7 team page · 8+9 demo + gallery
- Wave C (2 parallel): 10 participation + reliability · 11a seed + README + docs
- Wave D (1): 11b a11y/responsive pass, full-flow Playwright at phone and desktop widths,
  secret scan, final verification output pasted below.

## Log

- 2026-12-22 02:25 — Earlier session created the scaffold, docs/PLAN.md, `.env`,
  `.env.example`, a Prisma 6 draft schema and the two databases, then stopped when it saw
  this orchestrator session. Orchestrator committed that state (5d478e5, 392ec10).
  Nothing verified yet: no lint/type-check/test run has been made.

- 2026-12-22 02:52 — Feature 1 merged (caafc83). Built by one Opus subagent. Orchestrator
  read the diff (auth, test sign-in gating, proxy, callbackUrl sanitiser, gate guard,
  migration CHECK constraints) and re-ran everything on the branch and again on main.
  Test sign-in is registered only when ENABLE_TEST_LOGIN=true and NODE_ENV != production.
  Not verified: real GitHub OAuth (B-001); the CI workflow has never run on GitHub.
  Wave A started in .worktrees/{profile,gate,ideas}.

## Verification output

Latest full run on `main` at caafc83 (2026-12-22 02:51):

```
$ eslint . --max-warnings=0                      -> exit 0, no output
$ next typegen && tsc --noEmit                   -> Types generated successfully, exit 0
$ vitest run                                     -> Test Files 11 passed (11) / Tests 99 passed (99)
$ next build                                     -> exit 0 (routes: /, /_not-found, /api/auth/[...nextauth], /settings/profile, /signin, Proxy)
$ playwright test                                -> 16 passed, 1 skipped (skip-link keyboard test on the phone project, skipped on purpose)
```

## Honest report

Works: sign-in via the test path, sign-out, protected-page redirect, base layout, the full
database schema with its constraints. Not built yet: features 2-11. Untested: real GitHub
sign-in (see BLOCKED.md B-001).
