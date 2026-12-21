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
| 1 | Setup, CI, sign-in, layout, design tokens (+ full schema, test setup) | in progress | feat/01-foundation | — |
| 2 | Profile + public profile | not started | — | — |
| 3 | GitHub experience gate | not started | — | — |
| 4 | Post / edit / close idea | not started | — | — |
| 5 | Browse, filter, paginate ideas | not started | — | — |
| 6 | Join requests + team-limit race test | not started | — | — |
| 7 | Team page | not started | — | — |
| 8 | Demo submission | not started | — | — |
| 9 | Gallery + shipped projects on profiles | not started | — | — |
| 10 | Participation + reliability score | not started | — | — |
| 11 | Seed, README, a11y/responsive, full-flow Playwright, secret scan | not started | — | — |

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

## Verification output

None yet.

## Honest report

Nothing works yet beyond the default Next.js scaffold. No tests exist.
