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
| 12 | Explainable teammate matching (F-12) | **merged**, tagged `v1.1-matching` | feat/12-matching | 3d8b14e |
| 13 | In-app notifications (F-13) | **merged**, tagged `v1.2-notifications` | feat/13-notifications | db67e63 |
| 14 | Owner dashboard (F-14) | **merged**, tagged `v1.3-dashboard` | feat/14-dashboard | 11fd0af |
| 15 | Idea search + weekend countdown (F-15) | **merged**, tagged `v1.4-search-countdown` | feat/15-search-countdown | 5bc05c5 |
| 16 | GitHub webhook repo activity (F-16) | **merged**, tagged `v1.5-webhooks` | feat/16-webhooks | 1a7f776 |
| 17 | Live team updates (F-17) | **merged**, tagged `v1.6-live-team` | feat/17-live-team | 753b23e |
| 18 | A weekend that has passed (F-18) | **merged**, tagged `v1.7-missed-weekend` | feat/18-missed-weekend | a50df21 |
| 19 | Launch-readiness pass: 8 items, no new product features (D-027 to D-035) | **merged**, tagged `v1.8-launch-ready`; see "Launch readiness" below | fix/19, fix/20, feat/21 to feat/25, test/26, fix/27, docs/28, fix/29 | see the log |
| 11 | Seed, README, a11y/responsive, full-flow Playwright, secret scan | **merged**: integration A (140821f), seed + docs (1552485), integration B + full-flow test (5e92892), lock-test fix (b54fdb3), a11y pass (b1887d5). Manual browser pass done, its fixes merged (9c2e289). Tagged `v1-core` | feat/11a…11d, fix/manual-pass | 9c2e289 |

## Definition of done (from the original brief, "ShipWeekend build prompts.pdf")

- [x] All 11 features built and committed, one or more commits per feature.
- [x] Lint, type-check, unit tests and Playwright tests all pass, and the production
      build succeeds. Final command output pasted into this file.
- [x] Test sign-in path for local development and Playwright only, disabled in production.
- [x] Seed script: users who pass and fail the gate, ideas at every stage, a full team,
      a shipped demo.
- [x] README: setup from a fresh clone, environment variables, how to run tests,
      architecture diagram, key trade-offs with the rejected option for each.
- [x] docs/SETUP_FOR_HUMAN.md lists exactly what the owner must do in the morning.
- [x] docs/INTERVIEW_NOTES.md: per feature, main design decisions, alternatives rejected,
      likely interview questions with answers.
- [x] A search of the repo and git history finds no secrets.
- [x] Race test: many simultaneous accepts on real PostgreSQL, team never exceeds 4,
      a role slot never gets two members, run 20 times in a loop.
- [x] Full-flow Playwright test (sign in, post idea, request to join, accept, start team,
      submit demo, see it in the gallery) at phone and desktop widths.
- [x] This file ends with an honest report: what works, what is untested, what is in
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

- 2026-12-23 03:25 — Manual-pass fixes merged (9c2e289), docs and screenshots committed
  (99bad74), `v1-core` tagged on 99bad74. Details in the sections below.

- 2026-12-23 03:35 — Disk clean-up: removed the 7 merged worktrees (about 7.6 GB), 16
  merged local branches, 13 per-worktree test databases and the root `.next` folder.
  Kept: `shipweekend_dev`, `shipweekend_test`, `shipweekend_test_e2e`. Everything removed
  was fully merged into main (checked with `git branch --no-merged main`: empty) and
  every worktree was clean.

- 2026-12-23 03:40 — Hardening pass started (Opus subagent, `fix/hardening`). Spec for
  the first new feature written: docs/FEATURES.md F-12, explainable matching.

- 2026-12-23 — Hardening pass merged (ff19a01). A fresh Opus subagent reviewed every
  action, service, query, page and the auth code. Real bugs fixed, each with a test that
  failed before the fix:
  1. Starting a team left pending join requests PENDING for ever (requester kept
     reading "not decided yet", owner kept Accept buttons that always failed). Start now
     declines them in its locked transaction.
  2. `requestToJoin` checked "open, forming, role free" and then inserted without the
     team lock, so a close, start, role removal or last accept landing in between left a
     request that could never be accepted (or one silently deleted). The insert now
     re-checks under the same Team row lock as close, start, edit and accept.
  3. `updateIdea` / `closeIdea` took the idea id as an unvalidated bound argument; a
     hand-made call with a non-string threw a raw Prisma error (500). Now parsed with
     Zod; no data could be changed through this.
  One existing assertion changed: in `teams-start-lock.test.ts` the request left behind
  when a start beats an accept is now DECLINED, not PENDING (that was bug 1).
  New tests also cover `getIdeaDetail` (public fields only). Orchestrator read the diff
  and ran the branch with main merged in: lint 0, type-check 0, vitest 49 files / 595
  tests, build 0, race loop "all 20 runs passed in 76s", Playwright 167 passed /
  4 skipped. Main after the merge is the same tree as the checked branch.
  Found and left (low): a GitHub login reused by another account blocks that sign-in
  until the first user signs in again (production only, untestable here); requests and
  accepts are still possible on an idea whose weekend has passed if it is still open
  and forming; two gate re-checks at the same instant can both pass the 60 s cooldown.
  Worktree, branch and its test databases removed.

- 2026-12-23 — F-12 explainable matching merged (3d8b14e), tagged `v1.1-matching`. Pure
  matcher (`src/lib/matching.ts`, rules in `src/config/matching.ts`): skills against the
  stack and the role, experience level next to the owner's, shared daytime hours from
  the two IANA zones on the idea's Saturday; label Strong / Good / Partial from fixed
  rules; nothing ranked or filtered. Orchestrator read the three queries: viewer fit only
  for a signed-in viewer with a completed profile and never for own idea or own team;
  requester fit only for the idea's owner and only pending requests; only skills, level
  and time zone are selected. No existing test changed. Branch with main (including the
  hardening merge) merged in, and again on main after the merge: lint 0, type-check 0,
  vitest 52 files / 634 tests, build 0, Playwright 177 passed / 4 skipped.
  Not checked by hand in a browser yet. Now building: F-13 notifications (the one schema
  change in progress) and F-14 dashboard, each on its own branch.

- 2026-12-23 — F-13 in-app notifications merged (db67e63), tagged `v1.2-notifications`.
  One migration (`20261222215835_notifications`: enum + `Notification` table, nothing
  existing altered); applied to the dev database with `pnpm db:deploy`. Each of the five
  events writes its rows inside the event's own transaction through one `notify(tx, …)`
  function; close, start and accept share one `declinePendingRequests`. Mark-read is a
  conditional update on the session user's id; another user's id answers NOT_FOUND.
  Bell with unread count in the header, `/notifications` page (protected). No polling,
  email or push. No existing assertion changed; the race test now also counts
  notifications. Orchestrator read the migration, services, actions and proxy change
  and ran the branch with main merged in: lint 0, type-check 0, vitest 54 files / 683
  tests, build 0, race loop "all 20 runs passed in 97s", Playwright 185 passed /
  4 skipped. Main after the merge has the same code as the checked branch (diff outside
  docs: none); the next full run on main happens with the dashboard merge.
  Load note: with two subagents and a verification run at once the load average reached
  23 and a subagent's race loop took 739 s instead of about 90 s; nothing timed out.

- 2026-12-23 05:20 — F-14 owner dashboard merged (11fd0af), tagged `v1.3-dashboard`.
  `/dashboard` ("My weekend", protected): pending requests across the viewer's ideas
  with Accept/Decline through the existing actions and the requester's fit, my ideas,
  my teams with a next-step sentence, my own pending requests. No schema change; every
  query filtered by the session user; only name, username and avatar of other users.
  No existing assertion changed. Branch with main merged in: lint 0, type-check 0,
  vitest 57 files / 706 tests, build 0, Playwright 195 passed / 4 skipped. (The first
  run of that branch failed in type-check and 74 tests because the orchestrator had
  not regenerated the Prisma client in the worktree after the notifications migration;
  after `pnpm db:generate` everything passed. Not a code fault.)
  On main after the merge: lint 0, type-check 0, build 0, race loop "all 20 runs passed
  in 375s", Playwright 195 passed / 4 skipped; vitest **705 passed / 1 failed** on the
  first run: `join-race.test.ts`, a test factory's setup transaction took 5.4 s against
  Prisma's 5 s limit while a subagent's tests ran at the same time (load average 21).
  Re-run of the whole suite on main: 57 files / 706 tests passed. A load timeout in
  test setup, not a product fault, but it is a weakness of that test under load.
  From here on: one subagent or one verification run at a time.

- 2026-12-23 05:50 — F-15 idea search and weekend countdown merged (5bc05c5), tagged
  `v1.4-search-countdown`. `q` on `/ideas` (title and problem by escaped ILIKE, stack
  by exact lower-cased tag, words ANDed) inside the same `browseWhere` as the browse
  rule, so started, full and closed ideas never match. Countdown sentences from a pure
  function of the weekend date and the server clock on cards, idea page and team page,
  plus "Demo due in …" for a started team. No schema change. Existing tests: two
  fixtures gained the new `q` field; no assertion weakened.
  Differences from the spec, accepted: "Starts today" never occurs (the weekend starts
  at Saturday 00:00 UTC; the last hour reads "Starts in less than an hour"); a stack
  tag matches only as a whole tag, so "next" finds "next.js" only through title or
  problem text.
  Branch with main merged in: lint 0, type-check 0, vitest 59 files / 767 tests, build 0.
  Playwright first run: **206 passed / 3 failed / 4 skipped**: three phone tests in
  `gate.spec.ts` and `ideas.spec.ts` (files this branch did not touch) timed out within
  the same ten seconds while the load average was 41. Second run with the machine
  quiet: 209 passed / 4 skipped. Treated as a load stall; if these tests fail again on
  a quiet machine they need a real fix. Main after the merge has the same code as the
  checked branch; the next full run on main (with the race loop) happens with the
  webhook merge.

- 2026-12-23 06:25 — F-16 GitHub webhook repo activity merged (1a7f776), tagged
  `v1.5-webhooks`. Signed `POST /api/webhooks/github` (secret configured, else 503;
  body capped at 1 MB; HMAC-SHA256 checked on the raw bytes with a constant-time
  compare before anything is parsed; event allow-list; Zod on the payload), `RepoEvent`
  table (migration `20261222231925_repo_events`, unique per delivery and team, so a
  redelivery is stored once), "Repo activity" on the team page, connect steps for the
  owner only. Only started or shipped teams record events. Existing tests: one import
  line extended in `proxy.test.ts`; nothing weakened or deleted.
  Branch with main merged in: lint 0, type-check 0, vitest 61 files / 835 tests,
  build 0, Playwright 217 passed / 4 skipped.
  Main after the merge (migration applied to the dev database): lint 0, type-check 0,
  vitest 61 files / 835 tests, build 0, race loop 20/20 in 110s, Playwright
  217 passed / 4 skipped. Secret scan repeated: 0 history lines and 0 tracked files for
  the three real `.env` values; 0 token or private-key patterns.
  Not verified and known limits: no real GitHub delivery has ever been received (mocked,
  signed payloads only, as instructed); one app-wide secret, so an owner who is given
  it could forge events for another team's repository (per-team secrets would fix it);
  no rate limit on the endpoint; the feature is off until `GITHUB_WEBHOOK_SECRET` is
  set in `.env` (docs/SETUP_FOR_HUMAN.md §8).

- 2026-12-23 08:00 — F-17 live team updates merged (753b23e), tagged `v1.6-live-team`.
  `GET /api/teams/[id]/live` is a Server-Sent Events stream that sends only a hash
  ("version") of the team's data; the team page calls `router.refresh()` when it
  changes, so every page rule (chat link for members only) applies as on a normal
  load. Checks every 3 s, heartbeat every 25 s, closes itself after 5 minutes, closed
  while the tab is hidden, not opened once the weekend is over. No schema change, no
  new dependency. No existing test changed.
  The subagent's own two full Playwright runs each had 2 failures (223 passed), in
  `gate.spec.ts` then `ideas.spec.ts`, never in the new tests; both files passed alone.
  My run on the branch (main already in it): lint 0, type-check 0, vitest 65 files /
  888 tests, build 0, Playwright 225 passed / 4 skipped.
  Main after the merge: lint 0, type-check 0, vitest 65 files / 888 tests, build 0,
  race loop 20/20 in 109s, Playwright 225 passed / 4 skipped.
  Honest note on the flaky runs: this is the third time gate/ideas browser tests have
  timed out in a full run under load and passed on the next run. I have not found a
  product bug behind it, but I have not proven there is none. Each full run starts
  about eight worker browsers against one `next dev` server on a loaded laptop.
  Not verified: a production `next start`, a real proxy or serverless host (some cut
  long responses; the browser reconnects), real load (one small query per open page
  every 3 s), a real screen reader. No limit on open streams per client. (Stream cap and
  polling fallback added later: D-029, launch item 5.)
- 2026-12-23 08:00 — The six ordered features are done. Next, chosen by me: F-18
  "A weekend that has passed" (spec in docs/FEATURES.md).
- 2026-12-23 15:10 — Owner asked for the code on GitHub. Repository created
  (github.com/Mdsarfraz667/shipweekend), `main` and tags v1-core … v1.6-live-team pushed.
  This replaces the earlier "Do not push" rule; "do not deploy" still stands. The CI
  workflow ran on GitHub for the first time: one failure, the phone a11y test for the join
  form (pointer click landed on the fields above the button after the audit's viewport
  resizes; the CI screenshot showed the button uncovered). Fixed in the test by submitting
  with the keyboard (2025057); the pointer click at phone width stays covered by
  `sendJoinRequest`. CI on `main` after the fix: 888 Vitest tests, 225 Playwright passed /
  4 skipped.
- 2026-12-24 00:45 — F-18 merged (a50df21) and tagged `v1.7-missed-weekend`. Checked with
  `main` merged in, on GitHub CI (local Playwright in the repository root is blocked while
  the owner's dev server runs there): branch run 925 Vitest tests, 237 Playwright passed /
  4 skipped; the same on `main` after the merge. Local dev database migrated
  (`IDEA_RESCHEDULED`).
- 2026-12-24 00:50 — Owner instruction: no new product features after F-18. Launch-readiness
  pass, one item per branch, same review and merge rules, GitHub CI as the gate, then tag
  `v1.8-launch-ready`. Items: (1) real 404 for unknown ids, (2) closeIdea lock timeout,
  (3) rate limiting audit and limits, (4) Playwright against the production build,
  (5) live-stream cap and polling fallback, (6) /health, structured logging, backups,
  (7) email notifications with unsubscribe, (8) docs/DEPLOY.md. Do not deploy or change
  repository settings.
- 2026-12-24 01:35 — Launch item 2 merged (fix/20-close-idea-lock-timeout, D-028):
  `closeIdea`, `updateIdea`, `submitDemo` and `updateTeamSettings` now take the Team row
  through the shared `lockTeam` and its lock timeout; a stuck wait answers CONFLICT "try
  again". Branch CI with `main` merged in: 931 Vitest tests, 237 Playwright passed /
  4 skipped. Independent review: no critical or high findings, merge as is. Three
  follow-ups from it, all older than the branch, to do before the launch tag: (a) the
  connection pool in `src/server/db.ts` has no statement, lock, idle-in-transaction or
  connection timeout, so the plain inserts (`addTask`, `postUpdate`, participation,
  webhook repo events) can still wait behind a stuck Team lock and exhaust the pool;
  (b) database errors that `translateOrThrow` turns into a user message are not logged;
  (c) `closeIdea` and `updateIdea` take the lock before the owner check.
- 2026-12-24 02:20 — `main` after item 2: CI green, 236 Playwright passed / 4 skipped /
  1 flaky. The flaky one is `ideas.spec.ts` "no serious axe violations … at phone width":
  axe ran before the streamed document title arrived (`document-title`), passed on retry.
  A test race, to fix in the follow-up branch by waiting for the title before the scan.
- 2026-12-24 02:25 — Launch item 1 merged (fix/19-real-404, D-027). Cause: any
  `loading.tsx` above a page commits status 200 before `notFound()` runs. Fix: the home,
  `/ideas` and `/demos` pages and their skeletons moved into route groups (URLs
  unchanged), and a `(found)/layout.tsx` for teams, demos, ideas and profiles looks the id
  up before the skeleton streams; the idea edit route checks sign-in and ownership the
  same way. Review (no critical or high) asked for three fixes, all done: ids that no row
  can have are refused before the database (`src/lib/record-id.ts`; `/teams/%00` used to
  answer 404 but log a PostgreSQL error, in production builds too), two typed
  `revalidatePath` calls now include the route group, and the edit route is tested with
  an invalid session cookie. Branch CI with `main` merged in: 956 Vitest tests,
  265 Playwright passed / 4 skipped. Not tested: a valid session of a deleted user on the
  edit route; skeletons on client-side navigation in the production build.
- 2026-12-24 03:05 — `main` after item 1: CI green, 265 Playwright passed / 4 skipped.
- 2026-12-24 03:10 — Launch item 5 merged (feat/21-live-limit-polling, D-029). Open live
  streams are capped per viewer: 4 per signed-in user, 20 per network address for
  signed-out viewers (IPv6 counted per /64); over the cap the server answers 429 with
  Retry-After and the page polls instead of showing an error. Streams now end after 50 s
  (below common 60 s host limits) and reconnect; after three failed or short streams, or
  one that delivers nothing for 10 s, the page polls `GET /api/teams/[id]/live/version`
  every 10 s and retries a stream every 2 min; nothing runs while the tab is hidden.
  Review (no critical or high) asked for fixes, all done: polling no longer needs
  `AbortSignal.any` (missing in the oldest browsers this Next version supports), ±20%
  jitter on reconnect, poll and retry delays, the slot is taken before the version query
  so a refused request costs no database work, and two tests that could flake on a slow
  runner were made safe. Branch CI with `main` merged in: 1020 Vitest tests,
  269 Playwright passed / 4 skipped. Limits, stated plainly: the cap is an in-memory
  counter per server process, so several instances or a serverless host each count
  separately; without a trusted proxy setting `X-Forwarded-For` the signed-out cap can be
  evaded; nothing was tested on a real host that cuts connections or in a real older
  browser; the polling endpoint and stream opens have no rate limit yet (follow-up after
  item 3).
- 2026-12-24 04:25 — `main` after item 5: CI green, 269 Playwright passed / 4 skipped.
- 2026-12-24 05:40 — Launch item 6 merged (feat/23-health-logging-backup, D-031).
  `GET /health` runs `SELECT 1` with a 2 s limit and answers 200 or 503 with status,
  per-check result and a timestamp only (probes share one query, so they hold at most one
  connection); `GET /health/live` never touches the database. A small logger
  (`src/lib/logger.ts`, no dependency) writes JSON lines in production and redacts by
  field name and by value; all `console` calls in `src/` are replaced and ESLint
  `no-console` keeps it so. `scripts/backup.sh`, `scripts/restore.sh` and `docs/BACKUP.md`
  document dump and restore; the drill was run locally on seed data and the round trip
  runs in CI. The app's pool now has limits (`src/config/database.ts`: lock 5 s,
  statement 12 s, client query 14 s, idle in transaction 20 s, connection 12 s), which
  closes follow-ups (a) and (b) from item 2: `addTask`, `postUpdate`, participation and
  the webhook insert answer CONFLICT instead of hanging, and every database error that is
  turned into a user message is logged with its codes. Security review (no critical or
  high) asked for fixes, all done except one that was wrong (`errorFormat: "minimal"` is
  already the default and does not hide query arguments; documented). The first CI run
  failed on the backup round trip because the runner's PostgreSQL client tools were newer
  than the 16 server; the scripts now require matching major versions and CI installs
  `postgresql-client-16`. Branch CI with `main` merged in: 1120 Vitest tests,
  273 Playwright passed / 4 skipped. Not verified: a connection pooler (PgBouncer-style
  poolers may refuse the startup settings), a real half-open network, backups on real
  data or on a schedule. Next still prints uncaught errors itself, unredacted, next to
  our log line. On this loaded laptop the 12 s connection limit fired once during a
  Playwright run (two tests failed, passed on rerun); it did not recur on CI.
  `toggleTask` and `assignTask` are not wrapped and would answer 500 on a lock timeout.
  Follow-up (c) from item 2 (owner check before the lock in `closeIdea`/`updateIdea`) is
  still open.
- 2026-12-24 02:57 (local time; the "05:40" on the entry above was a wrong clock, the
  order of entries is right) — Launch item 7 merged (feat/25-email-notifications, D-033).
  Emails for a join request received (to the idea's owner), accepted and declined (to the
  requester) go through one `EmailSender` interface (`src/server/email/`). The only
  sender is the console one for development: it logs a masked preview through the
  redacting logger and refuses to run in production. With no provider configured
  (`EMAIL_PROVIDER` unset) nothing is sent and the settings page says so. Sending happens
  after the response, each send is given up after 10 s, and a failure never fails the
  request (only the error's name is logged). `User.emailNotifications` (migration
  `20261223192416_email_notifications`, default on) is the setting on the settings page;
  every email carries a signed unsubscribe link (`/unsubscribe`, key derived from
  `AUTH_SECRET`, so rotating that secret breaks old links). Titles that look like links
  are replaced with neutral words, invisible characters are stripped. Security review
  (no critical or high): five fixes done, one recorded and not fixed. Branch CI with
  `main` merged in: 1253 Vitest tests, 279 Playwright passed / 4 skipped, 0 flaky.
  Not verified: no real provider has ever sent a message, and sending through `after()`
  was seen only in tests. Not fixed: when a GitHub profile has no public email, Auth.js
  stores the account's primary address without checking that GitHub verified it (D-033);
  fixing it means overriding the provider's user-info request, which cannot be tested
  without real GitHub (B-001). A timed-out send is abandoned, not cancelled. In the
  development preview the unsubscribe link is redacted, so it cannot be clicked. The
  invalid-token rate limit on `/api/unsubscribe` waits for item 3.
- 2026-12-24 03:46 — Launch item 3 merged (feat/22-rate-limiting, D-030; the audit is
  in `docs/notes/22-rate-limiting.md`).
  **Before:** no entry point had a request rate limit. The only related controls were
  the 60-second cooldown on the gate re-check button and the cap on open live streams.
  **After** (a refused request gets 429 or the `RATE_LIMITED` result with a wait time):
  start a GitHub sign-in 300 / 10 min per address; OAuth callback 300 / 10 min per
  address (both counted only when the Auth.js cookie is present, so another website
  cannot spend a visitor's budget); post an idea 10 / hour per user; request to join
  20 / hour per user; gate re-check button 10 / hour per user plus the cooldown; other
  GitHub checks (`/ideas/new`, posting, joining) 10 / hour per user and a stored ERROR
  is reused for 60 s; team update 30 / hour; team task 60 / hour; GitHub webhook
  300 / min per address, before the body is read; open a live stream 30 / min (signed
  out 150) and live poll 60 / min (signed out 300), in memory; unsubscribe with a wrong
  token 60 / 10 min per address, in memory (a valid link is never counted or refused).
  Not limited, with reasons in the note: valid unsubscribe links, the email setting,
  `/health`, profile and settings saves, other edits, search and public pages, sign-in
  requests without the cookie. Counters live in PostgreSQL (`RateLimit`, migration
  `20261224010000_rate_limit`, one atomic statement) so several instances share them;
  each process also remembers refused keys so a flood costs no database work. Addresses
  are stored as an HMAC keyed from `AUTH_SECRET`. The client address comes from
  `X-Forwarded-For` counted from the right by `TRUSTED_PROXY_HOPS`; an invalid value is
  an error at start-up. If the limiter itself fails, each rule's own allow-or-refuse
  setting applies and it is logged. Security review (no critical or high): all findings
  fixed. Eight existing tests were changed because a fresh gate ERROR is now reused for
  60 s; their assertions are the same. Branch CI with `main` merged in: 1367 Vitest
  tests, 287 Playwright passed / 4 skipped, 0 flaky. Not verified: behind a real proxy,
  over HTTPS, or with several instances (in-memory limits are per process and multiply).
  A valid but wrong hop count cannot be detected and shows only as refusals in the log.
  With an invalid `TRUSTED_PROXY_HOPS` `next start` prints the error and stays up,
  answering 500. If the database hangs the limiter can wait up to 12 s, longer than
  GitHub waits for a webhook. The README still says CI has never run on GitHub, which is
  no longer true (to be corrected with item 8).
  CI on `main` after this merge (55a5100): 1367 Vitest tests, 286 Playwright passed /
  1 flaky / 4 skipped. The flaky one is `live-team.spec.ts:88`, the page-title race in
  the axe scan (see the entry of 05:40 above); its fix is on `test/26-e2e-flaky-races`,
  not merged yet.
- 2026-12-24 04:30 — Follow-up to launch item 2 merged (fix/27-lock-followups, correction
  under D-028). This closes follow-up (c): `closeIdea`, `updateIdea` and `submitDemo`
  took the team lock before checking the caller, so someone who was not the owner (or
  not a member) queued on a lock they could never use; they now get FORBIDDEN from a
  read without a lock, and the check under the lock still decides. `toggleTask` and
  `assignTask` answered 500 on a lock timeout and now answer CONFLICT like the other
  team writers. Tests were written first (5 failed before the fixes). Branch CI: 1375
  Vitest tests, 286 Playwright passed / 1 flaky (the same title race) / 4 skipped.
  Not fixed: `createIdea` and the profile, email-setting and notification writers are
  not wrapped and answer 500 on a statement timeout; if the connection pool is
  exhausted the new early reads probably answer 500 where CONFLICT came before (read
  from the code, not tested).
  CI on `main` after this merge (13ee50b): 102 test files, 287 Playwright passed /
  4 skipped, 0 flaky.
- 2026-12-24 05:25 — Flaky end-to-end tests fixed and merged (test/26-e2e-flaky-races).
  Two causes. (A) The axe `document-title` failures were a test race: Next streams
  `<title>` separately, so under `next dev` a page can be without a title for a moment
  after a load, a navigation or a refresh (up to 2 s on a loaded machine). On a
  production build the title always arrived before the heading, signed out. All specs
  now scan through one helper in `tests/e2e/helpers.ts` that waits for a non-empty title
  and fails clearly if none arrives; the copies in six specs are gone and no rule or
  assertion changed. (B) The 4px overflow at 320px was a real layout bug: user-written
  text made of one long word could not wrap, and how far it overflowed depended on the
  fonts. A worst-case test then found the same bug on the landing page (212px), the
  demo gallery and demo page, team pages, the profile and the join form. Fixed with one
  base rule, `main { overflow-wrap: anywhere }` in `src/app/globals.css` (tables keep
  `break-word`); per-element classes were removed. `expectNoHorizontalScroll` was also
  hiding overflow on the phone project, because it compared with `window.innerWidth`,
  which grows with the overflow under mobile emulation; it now compares with the layout
  width and names the elements past the edge. New `tests/e2e/long-words.spec.ts` covers
  every page that shows user text, for each kind of viewer. Branch CI with `main` merged
  in: 301 Playwright passed / 4 skipped, 0 flaky, 0 failed. Still possible: a second
  live refresh that starts while axe is scanning could leave the page untitled; not
  seen in any run. Not tested: the title on a production build while signed in. User
  text placed outside `main` later (header, footer) would need its own wrapping.
  CI on `main` after this merge (d4467c6): 301 Playwright passed / 4 skipped, 0 flaky.
- 2026-12-24 06:05 — Webhook security fix merged (fix/29-webhook-team-secret, D-034,
  correcting D-024). Found while writing the deployment guide: D-024 used one app-wide
  `GITHUB_WEBHOOK_SECRET` that the operator hands to every team owner, and the route
  trusted the repository named inside the signed payload. So anyone holding that secret
  could sign a payload naming another team's repository and put false activity (name,
  branch, commit message, PR title, a github.com link) on that team's page. A test that
  does exactly this stored a forged row on the old code. It could be abused since F-16
  (v1.5); no webhook was ever installed and nothing is deployed. Now each team has its
  own payload URL, `/api/webhooks/github/<team id>`, and its own secret, derived from
  the app secret with HKDF and never stored. The signature is checked with the URL
  team's key before any team query; an unknown team, a malformed id and a wrong
  signature all get the same 401; the raw app secret is refused; the payload must name
  that team's saved repository. The old URL is gone (404). The owner sees the URL and a
  "Show webhook secret" button (owner only, checked on the server, 20 an hour, never in
  the page's HTML, never logged). No schema change. Existing webhook tests moved to the
  new URL and secret with the same assertions; none deleted. Branch CI with `main`
  merged in: 1411 Vitest tests, 303 Playwright passed / 4 skipped, 0 flaky.
  Known limits: an owner knows one derived value and can test guesses of the app secret
  offline, so it must be long and random (`openssl rand -hex 32`; the code still accepts
  16 characters); changing the app secret changes every team's secret at once; an owner
  can still post false activity on their own team's page; no real GitHub delivery has
  ever been received. The builder could not run Playwright locally after the last merge
  of `main` (a safety check blocked its lock command and it did not retry); CI ran the
  full suite on that code.
  CI on `main` after this merge (87b490a): 303 Playwright passed / 4 skipped, 0 flaky.
- 2026-12-24 07:20 — Launch item 4 merged (feat/24-e2e-production-build, D-032).
  The Playwright suite now runs twice, locally and in CI: against the dev server
  (`pnpm test:e2e`) and against a production build (`pnpm test:e2e:prod`, which runs
  `pnpm build:e2e` into `.next-e2e` and `next start`). The build kind
  (`APP_BUILD_KIND`: production, e2e or development) is compiled in by `next.config.ts`,
  so a run-time variable cannot change it. A normal `pnpm build` contains no test
  sign-in form, no Credentials provider, no mock GitHub client and no test banner.
  **Security hole closed:** before this, `isTestLoginEnabled()` read `NODE_ENV` at run
  time, so a normal production build started with `NODE_ENV=development
  ENABLE_TEST_LOGIN=true GITHUB_API_MODE=mock` let anyone sign in as anyone (reproduced
  on `main` twice, by the builder and by the guide's author). Nothing was deployed.
  An e2e build refuses to build or start unless the database is on a loopback host with
  a dev/test name and `AUTH_URL` is local; it listens on localhost only and shows a
  banner. `pnpm check:prod-guards` (48 checks, in CI) builds a normal build with hostile
  variables, searches the compiled files, probes the sign-in routes and actions, checks
  that the e2e server does not answer on the LAN address, and fails on CI if its control
  is skipped. In development the test sign-in and mock GitHub now also need a dev/test
  database name; otherwise the server starts with them off and logs one warning. The
  owner's local database name passes. What differed on the production build and was
  fixed: `/dev/gate-preview` answered 200 and now answers 404; a stale `.next-e2e` broke
  the normal build's type check (the e2e build has its own tsconfig); after item 3
  merged, the guard caught the test provider's name back in the normal build (the
  sign-in itself still did not work) and that was fixed. Independent security review:
  could not reach the test sign-in in a normal build; its five smaller findings are all
  fixed. Branch CI with `main` merged in: 1461 Vitest tests, guards 48 PASS / 0 FAIL,
  Playwright 313 passed / 4 skipped / 0 flaky on each target. CI now takes about 25
  minutes (limit 40). Still open: `next start` run by hand with `E2E_BUILD=true` and
  without `-H localhost` listens on every address (D-032 says so); a database name that
  passes the rule can still be a real database; `join-race.test.ts` failed once locally
  under heavy load and never again, cause not found.
  CI on `main` after this merge (0418faf): Playwright 313 passed / 4 skipped / 0 flaky on
  the dev server and the same on the production build.
- 2026-12-24 08:10 — Launch item 8 merged (docs/28-deploy-guide, D-035).
  `docs/DEPLOY.md` (751 lines): what a deployment needs; every environment variable
  with what happens when it is missing or wrong (most of it observed on a local
  production build, not read from the code); variables that must not be set; the
  production GitHub OAuth app and its callback URL
  `https://<your-domain>/api/auth/callback/github`; the per-team webhook and the app
  secret; database users, TLS, migration steps and what to do when one fails; build and
  start; proxy settings and `TRUSTED_PROXY_HOPS`; health and logs; email; security
  notes; a go-live checklist where each item has a command or an observation; rollback;
  and a list of what was never done. Every variable name was cross-checked both ways
  against the code. Writing the guide found defects, handled as follows: the cross-team
  webhook forgery (fixed, D-034, entry above); missing sign-in settings passed start-up
  with `/health` at 200 — a production build now refuses to start when `DATABASE_URL`,
  `AUTH_SECRET` (32 characters or more, and not the `.env.example` placeholder),
  `AUTH_URL` (https, no path), `AUTH_GITHUB_ID` or `AUTH_GITHUB_SECRET` is missing or
  malformed, naming all of them at once (D-035; development and e2e builds are not
  affected); a wrong code comment about rotating `AUTH_SECRET`; wrong `AUTH_TRUST_HOST`
  text in three docs; the false sentence that CI had never run. Branch CI with `main`
  merged in: 1491 Vitest tests, guards 48 PASS / 0 FAIL / 0 SKIP, Playwright 313 passed
  / 4 skipped / 0 flaky on each target. Worth knowing: a refused start does not exit;
  the process stays up and every address, `/health/live` included, answers 500, and
  Next prints `Ready` before the error. `pnpm start` on a developer machine now needs a
  real `AUTH_SECRET` and non-empty GitHub values (`pnpm dev` does not).
  `pnpm install --prod` fails because the build needs dev dependencies; documented, not
  changed.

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

Problems found and fixed (branch `fix/manual-pass`, merged as 9c2e289; each has a test):

- A. "Open ideas" (browse and landing page) listed ideas whose team was full, started or
  shipped, and the idea page showed "Open" for them. Now browse lists only ideas that
  can take a teammate (D-017); the idea badge says Open / Team full / Building / Shipped /
  Weekend over / Closed; unfilled roles of a closed idea read "Closed".
- B. The same date appeared in four formats. One module (`src/lib/format-date.ts`, UTC):
  "Sat 26 Dec 2026", "22 Dec 2026", "22 Dec 2026, 20:36 UTC".
- C. A team whose weekend was over still said "Building" with every form; the goal could
  still be edited after the start, **and the server accepted it**. Now the goal is
  locked on the server once the team starts, tasks and updates are refused on the server
  after Monday 00:00 UTC, and the page shows "Weekend over" and a read-only record (D-018).
- D. A forming team's "Who took part?" card said "This team never started". It now says
  confirming opens after the weekend.
- E. The team chat link was sent to every visitor, signed-out included. Now members only,
  removed in the query, not just hidden (D-019).
- F. On a phone the 40 skills were one long column and the GitHub check panel sat below
  them. Skills are two columns on a phone; the panel has the anchor `#github-check`,
  every "see what is missing" link points to it, and it is shown above the form for
  users who have not passed.
- G. One error message, not two, for an empty test sign-in username; avatar initials
  from the display name everywhere and scaled to the avatar size; "We could not find
  that idea" with a "Browse ideas" action; "Loading idea…"; even Edit / Close buttons on
  a phone; reliability explanation as a lead sentence and three bullets.

After the merge all 38 states were captured again at both widths (the 76 files in
`docs/screenshots/` are from the fixed app) and the changed pages were looked at again.
Console and server log were clean again; no overflow; one h1 per page.

Orchestrator mistake during the pass: the first "non-member" screenshots 25 and 26 were
taken as seed-kai, who is a member of that team. The retake uses seed-cara.

Found and not fixed:

- The seeded demo has no screenshot, so the gallery shows a "NO SCREENSHOT" tile.
  Screenshot URLs must be absolute https and the seed must not depend on an outside
  host; validation was not loosened for this.
- `startTeam` is still allowed after the team's weekend has passed.
- Unknown idea, team and demo ids answer HTTP 200 with a not-found page, not 404. (Fixed
  later: D-027, launch item 1.)
- Left on purpose: the Next.js dev-tools badge in the screenshots (dev mode only); the
  three-row header on a phone when signed in; light theme only.

## Verification output

Final run for v1-core, on `main` at 9c2e289 (2026-12-23, run by the orchestrator). The
`v1-core` tag sits on the docs-and-screenshots commit directly after it; no code differs.

```
$ pnpm lint        (eslint . --max-warnings=0)      -> exit 0
$ pnpm typecheck   (next typegen && tsc --noEmit)   -> exit 0
$ pnpm test        (vitest run)                     -> Test Files  47 passed (47)
                                                       Tests  584 passed (584)
$ pnpm build       (next build)                     -> exit 0
$ RUNS=20 bash scripts/race-loop.sh                 -> race-loop: all 20 runs passed in 77s
$ pnpm exec playwright test                         -> 4 skipped
                                                       167 passed (4.3m)
```

The 4 skipped tests are keyboard-navigation tests that run on the desktop project only.

Secret scan on the same commit (17 refs, 111 commits; real values compared without
printing them):

```
AUTH_SECRET (length 55): history lines=0 tracked files=0 other files in checkout=0 files in worktrees=7
AUTH_GITHUB_ID (length 20): history lines=0 tracked files=0 other files in checkout=0 files in worktrees=0
AUTH_GITHUB_SECRET (length 40): history lines=0 tracked files=0 other files in checkout=0 files in worktrees=0
pattern gh[pousr]_..., github_pat_..., Ov23..., Iv1...., BEGIN ... PRIVATE KEY, AKIA...: 0 added lines in history each
tracked env files: .env.example only (placeholders)
```

The 7 worktree hits are the git-ignored `.env` copies inside `.worktrees/`, removed in
the disk clean-up. See the note at the top of this file about the GitHub client secret
that was once shown on screen (never committed): regenerating it is still advised.

## Honest report

(v1-core, 2026-12-23.)

**What works**, each covered by integration tests on real PostgreSQL and by Playwright at
desktop and phone widths: test sign-in (development and tests only; not registered when
NODE_ENV is production) and sign-out; protected-page redirects; onboarding, profile
settings and public profiles with shipped projects and reliability; the GitHub gate with
a mocked GitHub, its numbers panel and re-check; posting, editing and closing ideas;
browse with filters and pagination; join requests (request, accept, decline) with the
4-member limit held under 20 simultaneous accepts, 20 times in a loop; the team page
(goal, links, tasks, updates, start); demo submission, gallery and demo pages;
participation confirmation and the reliability score; the seed script; the whole flow
from sign-in to a demo in the gallery, in one Playwright test at both widths and once
more by hand in Chrome.

**What is untested or only partly tested:**

- Real GitHub sign-in and the real GitHub API have never been exercised. Every automated
  test uses the test sign-in and a mocked GitHub. Whether the merged-pull-request search
  counts what we expect with the `read:user` scope, and the exact rate-limit error
  shapes, are unverified (BLOCKED.md B-001).
- The CI workflow file has never run on GitHub (nothing was pushed).
- A production deployment has never been made; only `next build` was run. Playwright
  runs against `next dev`.
- Docker Compose was not used: Docker is not installed here, PostgreSQL is the local
  Homebrew server.
- Accessibility was checked with axe, keyboard-only tests and by eye; no screen reader
  was used.
- Test coverage was not measured as a percentage.
- The manual browser pass looked at 38 page states; it is not proof that every state
  of every page looks right.

**Known defects and limits:** the test sign-in (development only) can sign in as any
existing username and rewrites that user's stored gate numbers; the seeded demo has no screenshot.
Fixed since v1-core: `startTeam` after the weekend is refused (F-18, v1.7); `closeIdea` and
the other team writers use the shared lock timeout (D-028); unknown ids answer a real
404 (D-027).

**In BLOCKED.md:** B-001, real GitHub sign-in needs a manual sign-in by the owner.

## Launch readiness (v1.8-launch-ready, 2026-12-24)

Owner instruction: no new product features after F-18; eight launch-readiness items, one
per branch, same review and merge rules; do not deploy or change repository settings.
**Nothing was deployed and no repository setting was changed.**

| # | Item | Result | Decision |
|---|---|---|---|
| 1 | Unknown team, demo, idea and profile ids answer a real 404 | merged | D-027 |
| 2 | `closeIdea` uses the shared lock timeout (and the caller check now comes before the lock) | merged | D-028 |
| 3 | Rate-limit audit, then limits on sign-in, posting ideas, join requests, the gate re-check and the webhook (before and after are in the log entry of 03:46) | merged | D-030 |
| 4 | Playwright against the production build as well as the dev server, with a test-only sign-in that is compiled out of normal builds | merged | D-032 |
| 5 | A cap on open live streams per user and a fallback to polling | merged | D-029 |
| 6 | `/health` with a database check, structured logging, backup and restore procedure | merged | D-031 |
| 7 | Emails for join request received, accepted and declined, behind an interface with a console sender, and an unsubscribe setting | merged | D-033 |
| 8 | `docs/DEPLOY.md` | merged | D-035 |

Also merged during the pass, because the work found them: the cross-team webhook forgery
(D-034); long words in user text overflowing most pages at phone width; the flaky axe
title race in the tests; `toggleTask`/`assignTask` answering 500 on a lock timeout; a
production build starting without its sign-in settings (D-035).

**Security holes found and closed in this pass** (both existed on `main`, which is
public; nothing was deployed): (1) a normal production build started with
`NODE_ENV=development ENABLE_TEST_LOGIN=true GITHUB_API_MODE=mock` let anyone sign in as
anyone (D-032); (2) anyone holding the app-wide webhook secret, which owners were meant
to be given, could post false activity on any team's page (D-034).

**Still for the owner, before real users:**

- Regenerate the development GitHub OAuth client secret (note at the top of this file).
- B-001: real GitHub sign-in has never been exercised. It is a step in the go-live
  checklist of `docs/DEPLOY.md`.
- There is no real email provider. In production no email is sent until one is written
  behind `EmailSender` (D-033).
- Everything under "Not verified and known limits" in `docs/DEPLOY.md`: no deployment,
  no real webhook delivery, no real proxy or HTTPS, no pooler, no second app process,
  no load test, backups drilled on seed data only.

**Known defects and limits left open:** when a GitHub profile shows no email, the
account's primary address is stored without checking that GitHub verified it (D-033);
in-memory limits (live streams, live polls, wrong unsubscribe tokens) are per process;
`createIdea` and the profile, email-setting and notification writers answer 500 on a
statement timeout; a refused production start stays up answering 500 instead of
exiting; an owner can post false activity on their own team's page; one team's webhook
secret cannot be changed alone; search and public pages have no rate limit; sessions
cannot be ended one by one; `join-race.test.ts` failed once on this laptop under heavy
load and never again, cause not found; one process took 87 s to stop with a live stream
open, cause not found. The test sign-in can still sign in as any existing username and
rewrite that user's stored gate numbers, in development and e2e builds only, and only
on a database with a dev/test name.

**Not done that the standing rules ask for:** test coverage was not measured as a
percentage. Items 1 to 7 each had a reviewer the orchestrator started. The webhook fix
(D-034) and the lock follow-ups were reviewed only by an agent their own builder
started, plus a read of the new route and key derivation by the orchestrator. The
start-up check (D-035) and `docs/DEPLOY.md` had no separate reviewer; the orchestrator
read the guide's OAuth section, checklist, rollback and known limits. The flaky-test
and layout fixes had no separate reviewer.

### Final verification (GitHub Actions run 51476676330, `main` at d5ed847)

The `v1.8-launch-ready` tag sits on the docs commit directly after d5ed847; no code
differs. Local Playwright in the main checkout was not run, because the owner's dev
server holds port 3000 there; CI is the gate.

```
pnpm lint                 -> passed
pnpm typecheck            -> passed
pnpm test                 -> Test Files  107 passed (107)
                             Tests  1491 passed (1491)
pnpm build                -> passed
pnpm test:e2e             -> 313 passed (11.5m), 4 skipped, 0 flaky   (next dev)
pnpm test:e2e:prod        -> 313 passed (5.8m), 4 skipped, 0 flaky    (production build)
pnpm check:prod-guards    -> step passed (48 PASS / 0 FAIL / 0 SKIP on the last branch run)
```

The 4 skipped tests are keyboard-navigation tests that run on the desktop project only.

Secret scan on d5ed847 (36 refs, 291 commits; real values compared without printing):

```
AUTH_SECRET (length 55): history lines=0 tracked files=0
AUTH_GITHUB_ID (length 20): history lines=0 tracked files=0
AUTH_GITHUB_SECRET (length 40): history lines=0 tracked files=0
GITHUB_WEBHOOK_SECRET: not set in the local .env, nothing to compare
pattern gh[pousr]_..., github_pat_...: 1 added line each, both made-up fixtures in tests/unit/logger.test.ts
pattern Ov23..., BEGIN ... PRIVATE KEY, AKIA..., re_...: 0 added lines each
tracked env files: .env.example only (placeholders)
```
