# ShipWeekend — Progress

> **Secrets check, 2026-12-22 ~03:10 — action for the owner: regenerate the GitHub OAuth client secret.**
> - Git history: **no real secret was ever committed.** Every branch and every commit was
>   searched for the exact client ID, client secret and AUTH_SECRET from `.env`, and for
>   GitHub token/client-id patterns: zero matches. `.env` is not tracked.
> - `.env.example` on disk **still contained the real client ID and client secret** when
>   checked (an uncommitted edit; the placeholder replacement had not reached the file).
>   The orchestrator restored the committed placeholder version. It now holds
>   placeholders only.
> - While checking, the orchestrator printed `.env.example` expecting placeholders, so the
>   real client ID and secret were shown in this Claude Code session's output and are in
>   its local transcript file under `~/.claude/projects/`. They were not sent anywhere
>   else, logged by the app, or committed. Because they were displayed, treat the client
>   secret as exposed and regenerate it in GitHub (OAuth app -> "Generate a new client
>   secret"), then update `.env`.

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
| 2 | Profile + public profile | **merged** | feat/02-profile | 066bc80 |
| 3 | GitHub experience gate | **merged** | feat/03-gate | db99424 |
| 4 | Post / edit / close idea | built; back with a subagent to update to main (real gate) | feat/04-ideas | — |
| 5 | Browse, filter, paginate ideas | built; same branch as 4 | feat/04-ideas | — |
| 6 | Join requests + team-limit race test | built; back with a subagent (2 tests assumed the placeholder gate; startTeam lock) | feat/06-join | — |
| 7 | Team page | **merged** | feat/07-team | 1d159db |
| 8 | Demo submission | **merged** (form not yet mounted on the team page) | feat/08-demos | d607b1d |
| 9 | Gallery + shipped projects on profiles | **merged** (gallery and detail pages live; profile list mounts in the integration step) | feat/08-demos | d607b1d |
| 10 | Participation + reliability score | **merged** (service, formula, components, 40 tests); mounting on team page and profile is in the integration step — components not yet rendered in a browser | feat/10-participation | 9f1bd10 |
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

## Plan from here

Parallel limit is 3 subagents (owner, 2026-12-22 ~11:20): with 7 running, load average
reached about 45 on 8 cores and Playwright tests timed out. All subagents run on Opus (D-008).

Review rule added 2026-12-22 11:30: a branch is checked with current `main` merged into
it before it is merged, not only as it was written (see the log entry for feature 6).

- Wave A+B (7 parallel, running since 02:55-03:00, worktrees in `.worktrees/`):
  profile · gate · ideas (4+5) · join · teams · demos (8+9) · participation.
  Each owns a disjoint set of files; none changes the schema.
- Integration step (one subagent, after those are merged): mount GatePanel on
  /settings/profile, JoinSection on /ideas/[id], DemoSection and ParticipationSection on
  /teams/[id], ShippedProjects and ReliabilityCard on /u/[username]; landing page lists
  latest ideas and demos; Playwright for the join and participation flows.
- Feature 11 (after integration): seed script, README, docs/SETUP_FOR_HUMAN.md,
  docs/INTERVIEW_NOTES.md (from docs/notes/*), a11y + responsive pass, full-flow
  Playwright at phone and desktop widths, secret scan, final output pasted below.

## After DEFINITION OF DONE (owner instruction, 2026-12-22 ~03:00) — do not stop

1. `git tag v1-core` on the finished state. Never rewrite or delete that tag.
2. One hardening pass: a fresh subagent reviews the whole app for missing server-side
   permission checks, unvalidated input and untested paths. Fix real bugs only, each
   with a test.
3. New features, one at a time, in this order: (a) explainable teammate matching by
   skills, level and timezone; (b) GitHub webhook handler for repo activity on the team
   page, signature-checked, tested with mocked payloads; (c) live team updates on the
   team page; (d) own ideas, e.g. notifications for join requests, idea search, weekend
   countdown and reminders, owner dashboard, shareable demo cards.
4. Never build: built-in chat, video calls, a code editor, payments.
5. Per feature: short spec in docs/FEATURES.md (what, why chosen, how tested) BEFORE
   building; an Opus subagent on its own branch; merge only if lint, type-check, full
   test suite, Playwright and production build pass and no existing test was weakened
   or deleted; after 3 failed attempts abandon the branch, note it in docs/BLOCKED.md,
   pick the next.
6. Schema changes one at a time, with a migration, never in parallel.
7. Update this file and the README after each merge. Keep going until the owner replies.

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

- 2026-12-22 03:15 — Feature 10 merged (9f1bd10). Orchestrator read the service, action
  and pure formula; confirmer always comes from the session; membership read from the
  database; duplicate race mapped to CONFLICT. Re-ran on branch and on main: lint 0,
  type-check 0, vitest 139/139, build 0, Playwright 16 passed / 1 skipped.
  Playwright took 2.2 min instead of 12 s because six other subagents were running
  tests at the same time — slow, but no failures from load so far.

- 2026-12-22 ~04:00 — Feature 7 merged (1d159db). Orchestrator read the services
  (`requireRole` reads TeamMember from the database for every action; start is a
  conditional update that needs status FORMING and a goal). Branch: lint 0, type-check 0,
  vitest 143/143, build 0, Playwright 25 passed / 1 failed on the first run (a foundation
  sign-in test timed out under load), 26 passed / 1 skipped on the re-run. On main after
  the merge: lint 0, type-check 0, vitest 183/183, build 0, Playwright 26 passed / 1 skipped.

- 2026-12-22 ~04:30 — Feature 3 merged (db99424). Orchestrator read the evaluation, the
  check/cache/re-check code, the token handling, both GitHub clients and the auth diff.
  Branch: lint 0, type-check 0, vitest 157/157, build 0, Playwright 25 passed / 2 skipped.
  On main: lint 0, type-check 0, vitest 241/241, build 0, Playwright 35 passed / 2 skipped.
  Not verified against GitHub itself: whether the merged-PR search counts private
  repositories with the `read:user` scope, and the exact rate-limit error shapes.
  The gate panel is not yet mounted on /settings/profile.

- 2026-12-22 ~05:00 — Features 8 and 9 merged (d607b1d). The merge ran only after lint,
  type-check, vitest, build and Playwright all exited 0 on the branch. The owner then
  stopped the session, so the re-run on main happened at 11:22: lint 0, type-check 0,
  vitest 317/317, build 0, Playwright 48 passed / 2 skipped / **1 failed**
  (`demos.spec.ts` "no horizontal scroll at phone width": "Cannot use a pool after
  calling end on the pool"). Cause: with `fullyParallel`, Playwright runs a file's
  `afterAll` after each group of tests while the module stays loaded, so the shared
  database pool was closed early. A test bug, not an app bug. Fix built on
  `fix/e2e-pool` (worker-scoped pool fixture); being verified.

- 2026-12-22 11:30 — Feature 6: branch alone was green (lint 0, type-check 0, vitest
  157/157, build 0, Playwright 16 passed / 1 skipped) and the orchestrator merged it.
  On main, 2 of 375 tests then failed: they expected GATE_ERROR for an unchecked user,
  which was the placeholder gate's behaviour; the real gate re-checks GitHub and passes.
  The merge was undone (main was never pushed; main is back at d607b1d) and the branch
  went back to a subagent. Orchestrator mistake: the branch should have been checked
  with main merged in first. That is now the rule.

- 2026-12-22 11:55 — Pool fix (f0d45b5) and feature 2 (066bc80) merged. Orchestrator read
  the profile service, action and public query (the user id always comes from the session;
  the public profile exposes no email, id or gate numbers) and the sign-in change (users
  with no explicit destination go through /onboarding; the target is always internal).
  Profile branch with main merged in: lint 0, type-check 0, vitest 352/352, build 0,
  Playwright 62 passed / 3 skipped. On main after both merges: lint 0, type-check 0,
  vitest 352/352, build 0, Playwright run twice: 62 passed / 3 skipped both times
  (the 3 skips are keyboard tests that run on desktop only). The pool failure did not recur.

## Verification output

Latest full run on `main` at 066bc80 (2026-12-22 11:55):

```
$ eslint . --max-warnings=0        -> exit 0
$ next typegen && tsc --noEmit     -> exit 0
$ vitest run                       -> Test Files 26 passed (26) / Tests 352 passed (352)
$ next build                       -> exit 0
$ playwright test                  -> 62 passed, 3 skipped (1.3m); second run 62 passed, 3 skipped (1.2m)
```

## Honest report

(Interim, 2026-12-22 11:55. Replaced by the final report when the work is done.)

Works on main, with tests: test sign-in and sign-out, protected-page redirects, profile
editing, onboarding and public profiles, the GitHub gate with a mocked GitHub, the team
page (goal, links, tasks, updates, start), demo gallery and demo pages, the
participation and reliability services.

Built but not on main: posting and browsing ideas, join requests and the race test.

Not yet wired into pages (so never seen in a browser): the gate panel on the profile
settings page, the demo form and participation section on the team page, shipped
projects and reliability on public profiles.

Not started: seed script, README, SETUP_FOR_HUMAN, INTERVIEW_NOTES, the full-flow
Playwright test. Untested: real GitHub sign-in (BLOCKED.md B-001); CI has never run on GitHub.
