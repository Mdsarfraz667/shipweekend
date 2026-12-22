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
| 4 | Post / edit / close idea | **merged** | feat/04-ideas | 5cf6be3 |
| 5 | Browse, filter, paginate ideas | **merged** | feat/04-ideas | 5cf6be3 |
| 6 | Join requests + team-limit race test | **merged**, join section mounted on the idea page (5e92892) | feat/06-join | 6bcbfc3 |
| 7 | Team page | **merged** | feat/07-team | 1d159db |
| 8 | Demo submission | **merged**, form mounted on the team page (140821f) | feat/08-demos | d607b1d |
| 9 | Gallery + shipped projects on profiles | **merged**, list mounted on public profiles (140821f) | feat/08-demos | d607b1d |
| 10 | Participation + reliability score | **merged**, mounted on the team page and public profiles (140821f) | feat/10-participation | 9f1bd10 |
| 11 | Seed, README, a11y/responsive, full-flow Playwright, secret scan | **merged**: integration A (140821f), seed + docs (1552485), integration B + full-flow test (5e92892), lock-test fix (b54fdb3), a11y pass (b1887d5). Manual browser pass done; its fixes are on `fix/manual-pass` | feat/11a…11d | b1887d5 |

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

## Before tagging v1-core (owner instruction, 2026-12-23) — manual browser pass

After the accessibility branch (feat/11d-a11y) is merged and before `git tag v1-core`:

1. `pnpm db:seed` and start the app exactly as the README tells a new developer, to
   prove those steps work.
2. In a real browser, walk every page as each kind of seeded user: signed out, a passing
   user, a failing-gate user, an idea owner with pending requests, a team member, a
   non-member. Do the whole flow by clicking: post an idea, request to join, accept, set
   the goal, start the team, add a task, post an update, submit a demo, see it in the
   gallery and on the profile.
3. Screenshot every page at 390px and 1280px into `docs/screenshots/`. Look at each one
   and judge it as a designer would: broken layout, overlapping or cut-off text, ugly
   spacing, missing empty or error states, anything unfinished.
4. Check the browser console and the server log for errors or warnings on every page.
5. Fix every real problem, each with a test where a test makes sense, verify, merge.
   List what was found and fixed, and what was left, in this file.
6. Stop the dev server when done. One browser run at a time, using the shared lock.
   Then final verification and tag v1-core.

## After v1-core (owner instruction, 2026-12-23 ~02:40; replaces the 2026-12-22 list) — do not stop

Resume rule: after any interruption, read this file and `git log`, check which branches
are unmerged, and continue from there without redoing merged work.

1. Finish v1-core: manual-pass fixes merged, final full verification, honest report,
   secret scan repeated, then `git tag v1-core`. Never move or delete that tag.
2. Free disk space (the drive was 92% full): remove worktrees, local branches, `.next`
   folders and per-worktree test databases that are fully merged.
3. One hardening pass: a fresh subagent reviews the whole app as a strict senior
   engineer for missing server-side permission checks, unvalidated input and untested
   paths. Real bugs only, each with a test.
4. New features, one at a time, in this order:
   1. Explainable teammate matching on the idea page and browse page: why a developer
      fits a role (skills overlap, experience level, timezone overlap in hours), in
      plain words. Tag `v1.1-matching`.
   2. In-app notifications: a bell with unread count for join request received,
      accepted, declined, team started, demo submitted. Tag `v1.2-notifications`.
   3. Owner dashboard: my ideas, pending requests across them, my teams and their stage.
   4. Idea search by text, weekend countdown and "starts in N days" on idea and team pages.
   5. GitHub webhook handler for repo activity on the team page, signature-checked,
      tested with mocked payloads only.
   6. Live team updates on the team page.
   Then own choices: whatever most helps a developer form a team, ship on the weekend,
   or show proof of work. Never build: chat, video calls, a code editor, payments.
5. Rules for every new feature: spec in docs/FEATURES.md first (what, why, how tested);
   own branch, Opus subagent; at most 3 subagents, one Playwright run at a time through
   the shared lock, drop to 1 if load causes timeouts; check the branch with main merged
   in; merge only if lint, type-check, all tests, build and Playwright pass and no
   existing test was weakened or deleted; re-run everything on main after the merge;
   never leave main red, revert instead; schema changes one at a time with a migration;
   every permission on the server, Zod on all input, loading/empty/error states,
   keyboard and screen-reader accessible, works at 320px; after each merge tag it and
   update this file, README and docs/INTERVIEW_NOTES.md; after 3 failed attempts abandon
   the branch, note it in docs/BLOCKED.md, move on. Never print, log or commit `.env`
   values. Do not push or deploy.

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

- 2026-12-23 00:10 — Session resumed after a machine restart. Yesterday afternoon
  Playwright could not be trusted: load average was about 25 on 8 cores (three dev
  servers compiling at once plus macOS background services) and up to 19 tests timed
  out per run. With the machine quiet the same branch gave 80 passed / 3 skipped in 55 s.
  New rule: only one Playwright run at a time on the machine, through a shared lock
  directory in the scratchpad; every subagent brief includes it.

- 2026-12-23 00:12 — Features 4 and 5 merged (5cf6be3). The subagent had merged main into
  the branch and replaced the placeholder-gate tests with tests of the real gate
  (GATE_FAILED vs GATE_ERROR, nothing written in either case). Orchestrator read the
  service: gate checked before the write; owner, OPEN and FORMING re-checked under the
  Team row lock for edit and close. Branch: lint 0, type-check 0, vitest 446/446, build 0,
  Playwright 80 passed / 3 skipped. Same on main after the merge.

- 2026-12-23 00:20 — Feature 6 merged (6bcbfc3), second attempt. Branch with main merged
  in: lint 0, type-check 0, vitest 515/515, build 0, Playwright 80 passed / 3 skipped
  (first run had 1 failure, the demos screenshot test race described below).
  `RUNS=20 bash scripts/race-loop.sh`: "race-loop: all 20 runs passed in 124s"; every
  gated iteration saw 10 backends waiting on the team lock, so the accepts overlapped.
  `startTeam` now takes the same Team row lock as accept. On main: lint 0, type-check 0,
  vitest 515/515, build 0, Playwright 80 passed / 3 skipped.

- 2026-12-23 00:27 — Integration part A merged (140821f) together with a fix for a flaky
  demos test (the lazy screenshot `<img>` is replaced by its placeholder while the test
  scrolls to it; the test now retries the scroll; no assertion changed). Mounted: gate
  panel on /settings/profile, demo form and participation on /teams/[id], shipped
  projects, reliability and verified badge on /u/[username], latest demos on the landing
  page; the sign-in Referer heuristic became an explicit validated form field.
  Branch with main merged in: lint 0, type-check 0, vitest 531/531, build 0, Playwright
  114 passed / 3 skipped, twice. On main: lint 0, type-check 0, build 0, Playwright
  114 passed / 3 skipped, vitest **530 passed / 1 failed**; the failing test passed when
  re-run alone. It is `teams-start-lock.test.ts` (came in with feature 6): it reads
  `pg_stat_activity` and sometimes sees the previous statement's text. A flaky test, not
  a locking bug as far as is known; a subagent is finding the exact cause and fixing it
  on `fix/start-lock-test`. Main is therefore not fully green at this commit.

- 2026-12-23 00:47 — Seed and docs merged (1552485): `prisma/seed.ts` + `prisma/seed/*`,
  README, docs/SETUP_FOR_HUMAN.md, docs/INTERVIEW_NOTES.md, D-011..D-016. Orchestrator ran
  on the branch: `pnpm db:seed` twice with identical row counts ("users 11, ideas 7,
  roleSlots 17, teams 7, members 17, joinRequests 14, tasks 5, updates 2, demos 1,
  confirmations 18"); `NODE_ENV=production pnpm db:seed` exits 1 with "Refusing to seed".
  On main: lint 0, type-check 0, vitest 538/538, build 0, Playwright 114 passed / 3 skipped.

- 2026-12-23 01:06 — Integration part B merged (5e92892): join section on the idea page,
  open ideas on the landing page, "Post an idea" in the header, `full-flow.spec.ts`
  (sign in, post idea, request, accept, goal, start, task, update, demo, gallery, profile,
  participation) on desktop and phone. On main: lint 0, type-check 0, vitest 544/544,
  build 0, Playwright 132 passed / 3 skipped.

- 2026-12-23 01:10 — Flaky `teams-start-lock.test.ts` fixed (b54fdb3). Cause:
  `pg_stat_activity.query` is a snapshot while `wait_event_type` is live, so the test
  could read the previous statement. It now polls for waiters whose query is the
  `FOR UPDATE` and checks `pg_blocking_pids`. On main: vitest 544/544 three times in a row.
  Secret scan at this commit: 16 refs, 91 commits, 0 hits for the real AUTH_SECRET,
  AUTH_GITHUB_ID and AUTH_GITHUB_SECRET values in history or tracked files, 0 token or
  private-key patterns; the only tracked env file is `.env.example` (placeholders).

- 2026-12-23 01:54 — Accessibility and responsive pass merged (b1887d5): focus moves to
  the first invalid field and to `main` on route change, 44px touch targets, heading
  levels, `global-error.tsx`, `a11y-routes.spec.ts` (axe, structure and 320px checks on
  every route, keyboard-only core path). Branch with main merged in and then main:
  lint 0, type-check 0, vitest 41 files / 544 tests, build 0, Playwright 153 passed /
  4 skipped (3.8m).

## Manual browser pass (2026-12-23, on main at b1887d5)

How it was done: `pnpm install --frozen-lockfile`, `pnpm db:deploy`, `pnpm db:seed`,
`pnpm dev`, exactly as the README says (all four worked; the app answered 200). A script
drove a real Chromium through 38 page states at 390px and 1280px (76 screenshots in
`docs/screenshots/`), recording console messages, page errors and HTTP status for each.
The orchestrator looked at every screenshot. The whole flow was then clicked through by
hand in Chrome as seeded users: Ben posted an idea, Cara asked to join, Ben accepted, set
the goal, started the team, added a task, posted an update and submitted a demo; the demo
appeared in the gallery, on its own page, on the landing page and on both profiles.

Console and server log: no errors or warnings on any page. The only non-200 response was
the expected 404 for an unknown URL. No horizontal overflow at 390 or 1280; every page
has one h1 and a title.

Problems found (fixes on `fix/manual-pass`; this list is completed when it is merged):

- A. "Open ideas" (browse and landing page) listed ideas whose team was full, started or
  shipped; the idea page showed the badge "Open" for them; a closed idea showed its
  empty role as "Open".
- B. The same date appeared in four formats ("Sat 26 Dec 2026", "Sat, Dec 26, 2026",
  "Sat, 19 Dec 2026", "Dec 22, 2026").
- C. A team whose weekend was over and that never shipped still said "Building" and
  showed every form; a started or shipped team still showed the goal edit form.
- D. A forming team's "Who took part?" card said "This team never started".
- E. The team chat link was shown to every visitor, including signed-out ones.
- F. On a phone the 40 skill checkboxes were one long column and the GitHub check panel
  sat below them, although failing users are sent to that page to see their numbers.
- G. Smaller: two error messages for an empty test sign-in username; header avatar
  initials taken from the username ("SE" for every seed user); tiny initials in the
  large profile avatar; idea not-found heading said "page"; "Loading ideas…" on a single
  idea; uneven Edit / Close buttons on a phone; dense reliability paragraph; the seeded
  demo had no screenshot.

Orchestrator mistake during the pass: the "non-member" screenshots 25 and 26 were taken
as seed-kai, who is a member of that team. They are retaken with a real non-member.

Left as it is, on purpose: the Next.js dev-tools badge visible in the screenshots (dev
mode only); the three-row header on a phone when signed in; light theme only; unknown
idea/team/demo ids answer HTTP 200 with a not-found page instead of 404.

## Verification output

Latest full run on `main` at 140821f (2026-12-23 00:25):

```
$ eslint . --max-warnings=0        -> exit 0
$ next typegen && tsc --noEmit     -> exit 0
$ vitest run                       -> Test Files 1 failed | 38 passed (39) / Tests 1 failed | 530 passed (531)
                                      (teams-start-lock.test.ts, flaky; passes alone: 6 passed)
$ next build                       -> exit 0 (15 routes)
$ playwright test                  -> 114 passed, 3 skipped (1.6m)
$ RUNS=20 bash scripts/race-loop.sh (on feat/06-join before merge) -> all 20 runs passed in 124s
```

## Honest report

(Interim, 2026-12-23 00:30. Replaced by the final report when the work is done.)

Works on main, with unit, integration and browser tests: test sign-in and sign-out,
protected-page redirects, profile and onboarding, public profiles with shipped projects
and reliability, the GitHub gate with a mocked GitHub and its panel on the settings page,
posting, editing, closing and browsing ideas, the team page (goal, links, tasks, updates,
start), demo submission from the team page, the gallery and demo pages, participation
confirmation.

Works in services and integration tests but not yet reachable in the browser: join
requests (request, accept, decline) and the team-limit race test. The join section is
not mounted on the idea page yet.

Known defect on main: one flaky integration test (see the log entry for 140821f).

Not finished: seed script, README, SETUP_FOR_HUMAN, INTERVIEW_NOTES, full-flow Playwright
test, final secret scan. Untested: real GitHub sign-in (BLOCKED.md B-001); CI has never
run on GitHub.
