# ShipWeekend — Decisions

Each entry: the choice, the reason, and the option rejected.

## D-001 Orchestration: one foundation branch, then parallel worktrees
Foundation (dependencies, full Prisma schema, sign-in, test setup, layout) is built by one
subagent. After it is merged, up to 3 subagents run in parallel, each in
`.worktrees/<name>` on its own branch, only on tasks with disjoint files.
Rejected: building features strictly one after another (slower, no benefit once the
schema is fixed).

## D-002 `cacheComponents` is off
Almost every page reads the session and the database per request, so nothing would be
cached anyway. With Cache Components on, every such read needs a `<Suspense>` boundary or
the build fails, which adds risk for no user benefit here. `partialPrefetching` requires
`cacheComponents`, so it is off too.
Rejected: keeping the create-next-app default (`cacheComponents: true`).

## D-003 Prisma 7 with the `pg` driver adapter
Prisma 7.10.1 is the newest stable release (8.x is still a release candidate).
The earlier Prisma 6 draft schema is rewritten for 7.
Rejected: Prisma 6 (older major), Prisma 8 RC (not stable).

## D-004 The whole schema lands in the foundation migration
All tables in docs/PLAN.md §2 are created up front, including the CHECK constraints,
so parallel feature branches never need a migration. Schema changes are never parallel.
Rejected: one migration per feature (would force features to be built serially).

## D-005 JWT sessions, with the Prisma adapter for users and accounts
Auth.js Credentials sign-in (needed for the test sign-in path) only works with JWT
sessions. The adapter still stores `User` and `Account` (the GitHub token the gate needs).
Rejected: database sessions (cannot be combined with the Credentials test sign-in).

## D-006 Test sign-in never exists in a normal production build
`ENABLE_TEST_LOGIN=true` turns on a username-only sign-in for local development and
Playwright. It is ignored in a normal production build (`pnpm build`). Mock GitHub
(`GITHUB_API_MODE=mock`) follows the same rule.
Rejected: a flag that also works in production builds (could be switched on by mistake).

Updated by D-032: "production build" is now decided when the code is compiled, not by
reading `NODE_ENV` while it runs, and Playwright also runs against a separate e2e build.

## D-007 Per-worktree test databases and ports
Tests in a worktree use a database name and dev-server port derived from the worktree
name, so parallel subagents cannot wipe each other's data.
Rejected: one shared test database (parallel runs would corrupt each other).

## D-008 Subagents run on Opus; the orchestrator plans, reviews and verifies
Owner instruction: every subagent is started with its model set to Opus explicitly
(the Agent tool's `opus` setting — the tool offers no version picker, so this is the
newest Opus it resolves to, expected to be Opus 5.5; the exact version is not visible to
the orchestrator). The first foundation subagent was started before this instruction on
the orchestrator's model; it was stopped after a few minutes with no files written and
restarted on Opus.

## D-009 Up to 10 parallel subagents; features built against shared contracts
Owner raised the parallel limit from 3 to 10. Features 2-10 are built at the same time,
each in its own worktree with a fixed list of files it may touch. Features that need a
page owned by another branch (join form on the idea page, demo and participation on the
team page, gate panel on settings, shipped projects and reliability on the profile) ship
as self-contained server components and are mounted in one integration step afterwards.
Rejected: waiting for each page to merge before starting the next feature (slower), or
letting two branches edit the same page (merge conflicts).

## D-010 Reliability score formula
A team counts for a user only when it started, its weekend has ended, and at least 2
DIFFERENT teammates answered about that user. Votes are weighted 1/k for a teammate's
k-th counted team with the same user (oldest weekend first). Two neutral starting votes
(one yes, one no) are added:
`score = round(100 x (1 + sum(w x tookPart)) / (2 + sum(w)))`, shown as 0-100, or
"Not enough data yet" when no team counts. Constants live in src/config/reliability.ts.
How it resists two friends voting each other up: a pair alone never reaches the
2-distinct-voter minimum, so 2-person teams produce no score at all; one friend's yes
cannot outvote an honest no (friend yes + honest no = 50); teaming with the same friend
again adds only 1/2, 1/3, ... of a vote. Known limit: three colluding people on one team
can still vouch for each other; stopping that needs outside evidence (e.g. repo
activity), which is a later feature. Full worked examples: docs/notes/10-reliability.md.
Rejected: plain average of yes votes (two friends reach 100%), owner-only rating,
self-report.

## D-011 GitHub fields used by the gate, and the OAuth scopes requested
Scopes: `read:user user:email` (set in `src/auth.ts`), nothing else. Fields, read by
`src/server/github/live-client.ts` in two GraphQL POSTs to `https://api.github.com/graphql`
with the user's own token (`Account.access_token`, 10-second timeout, Zod-validated):
1. `viewer { login createdAt contributionsCollection { contributionCalendar { totalContributions } } }`
   → account age (UTC calendar days since `createdAt`) and contributions in the last 12
   months (no `from`/`to`, so the default last-year window).
2. `search(query: "is:pr is:merged author:<login>", type: ISSUE, first: 1) { issueCount }`
   → merged pull requests authored. Needs the login from step 1, so it is a second request;
   the login is checked against the GitHub login pattern and passed as a variable.
Branches and repositories are not read. `read:user` lets the contribution calendar include
private contributions; it does not give access to private repositories, so search most
likely misses merged PRs in private repos. Neither is verified against the real API
(docs/notes/03-gate.md, docs/SETUP_FOR_HUMAN.md §7).
Rejected: the `repo` scope (would count private merged PRs, but grants full read/write
access to the user's private code — far too much for a gate).

## D-012 Team-limit locking: Team row lock + recount + database constraints
`acceptRequest` (src/server/services/join-requests.ts) runs one READ COMMITTED transaction:
`set_config('lock_timeout', '5000ms', true)`, `SELECT … FROM "Team" WHERE id = $1 FOR UPDATE`,
then re-reads the request (PENDING), owner, idea OPEN, team FORMING, slot belongs to the idea
and is empty, and requires `max(memberCount, COUNT(*) of TeamMember rows) < 4`; then inserts
the member, increments `memberCount`, marks the request ACCEPTED only `WHERE status =
'PENDING'`, and declines competing requests (all pending ones when the team becomes full).
`declineRequest` takes the same lock. Backstops in the database: `TeamMember unique(roleSlotId)`,
`unique(teamId, userId)`, `JoinRequest unique(ideaId, userId)`, `CHECK (memberCount BETWEEN 1 AND 4)`.
Their violations, plus lock timeout / deadlock / serialization failure, are translated from
the SQLSTATE into `CONFLICT` or `RULE_VIOLATION`; anything else is re-thrown. Transaction
settings (lock 5 s, pool wait 10 s, cap 15 s) live in `src/config/join.ts`.
Evidence: tests/integration/join-race.test.ts (20 iterations per scenario, lock waiters
observed in `pg_stat_activity`), run 20 times by scripts/race-loop.sh.
Rejected: SERIALIZABLE + retry loop (correct, but losers fail with 40001 and must retry;
harder to test, no extra safety once writers are serialised); `pg_advisory_xact_lock`
(locks a made-up number, every other code path must remember it; a row lock is honoured
by any `UPDATE "Team"` automatically); optimistic `UPDATE … WHERE memberCount < 4` (protects
the count but not the slot or the PENDING check); constraints alone (raw errors as normal
control flow, and owner/status rules cannot be constraints); locking the RoleSlot row
(accepts for different slots would both see "3 members").

## D-013 `startTeam`, `updateIdea` and `closeIdea` take the same Team row lock
Every change to a team's membership or state locks the Team row first, so start, accept,
decline, edit and close for one team run one after another and each re-reads under the lock.
- `startTeam` (src/server/services/teams.ts): owner check outside the lock (strangers never
  queue), then the shared `lockTeam` helper with `TEAM_LOCK_TX_OPTIONS`, re-read status and
  goal, and a conditional `updateMany(… status FORMING, goal not null)` kept as a backstop.
  A lock wait over 5 s returns `CONFLICT` "try again". Tested by
  tests/integration/teams-start-lock.test.ts (both queue orders behind a held lock, and 20
  concurrent start+accept iterations).
- `updateIdea` / `closeIdea` (src/server/services/ideas.ts, `loadForOwnerChange`):
  take the Team row lock before checking owner, OPEN and FORMING. Since D-028 this is the same
  `lockTeam` helper, with the same lock timeout and transaction settings.
Note: docs/notes/06-join.md still lists "closeIdea does not take the team lock" as a known
residual; the code on main does take it, so that residual no longer applies.
Rejected: start as a bare conditional update (the data was already safe because accept
re-reads status under its lock, but start then blocked only on its final UPDATE and the
order of a start and a queued accept was less clear).

## D-014 Reliability formula — recorded in full in D-010
D-010 above holds the complete formula, constants, the anti-collusion reasoning and the
known limits; docs/notes/10-reliability.md has the worked examples. No change since.

## D-015 Playwright database pool is a worker-scoped fixture
tests/e2e/db.ts exports `test` extended with a `db` fixture: one `pg.Pool` (max 2) per
Playwright worker, created when the worker starts and ended when it exits. Plain `pg`
because the generated Prisma 7 client is ESM-only and Playwright's CommonJS loader cannot
import it.
Rejected: a module-level pool closed in `test.afterAll`. With `fullyParallel`, Playwright
runs a file's `beforeAll`/`afterAll` around each group of tests while the module stays
loaded, so the pool was ended while later groups in the same worker still used it
("Cannot use a pool after calling end on the pool", seen on main on 2026-12-22).

## D-016 Only one Playwright run at a time on the build machine
Every agent takes a shared lock directory in the session scratchpad before running
`pnpm test:e2e` and releases it afterwards; other agents wait. Reason: with several agents
each starting `next dev` and Playwright at once, load average reached ~25–45 on 8 cores and
up to 19 tests per run timed out; with the machine quiet the same branch passed
(80 passed / 3 skipped in 55 s). The timeouts were machine load, not app bugs.
Rejected (reasoning added when this entry was written; the rule itself was recorded in
docs/PROGRESS.md on 2026-12-23 00:10): raising Playwright timeouts further (hides real
slowness and still flakes) and fewer workers per run (each run still starts its own dev
server and compiles it).

## D-017 "Open ideas" means an idea that can still take a teammate

Found in the manual browser pass (2026-12-23). Browse and the landing page list an idea
only when it is OPEN, its team is still FORMING and at least one role is unfilled. The
server already refused join requests to a started team, so listing those ideas under
"looking for teammates" was misleading. The idea page stays reachable by link and its
badge says Open, Team full, Building, Shipped, Weekend over or Closed.
Rejected: keep listing every OPEN idea and only change the badge (the list would still
promise something the server refuses).

## D-018 After the start and after the weekend, a team's record is fixed

The goal can be edited only while the team is FORMING (the brief: starting locks in the
plan). From Monday 00:00 UTC after the weekend, tasks and progress updates are read-only
(the server refuses the writes; the forms are not rendered), and a started team that did
not ship reads "Weekend over". Repo and chat links stay editable by the owner. No schema
change: the state is derived from the weekend date and the injected clock.
Known gap, left: `startTeam` is still allowed after the weekend has passed.

## D-019 The team chat link is for members only

`getTeamPage` returns `chatUrl: null` to anyone who is not a member of the team, so an
invite link cannot be read by a visitor or a signed-out user. The repository link stays
public. Rejected: hiding it in the component only (the value would still be sent).

## D-020 Matching explains with sentences and fixed rules, and never ranks

F-12 shows why a developer fits a role as sentences (stack, role skills, level, shared
daytime) and a label from fixed thresholds in `src/config/matching.ts`, computed by a pure
function. It is display only: browse order and pagination stay "soonest weekend first",
and who may request or accept is unchanged. Fit is computed only for a signed-in viewer
with a completed profile, never for their own idea or team, and requester fit only for
the owner and only for pending requests. Shared daytime uses the idea's Saturday in both
IANA zones (built-in `Intl`); an unknown zone counts as 0 hours. Fit is shown only while
the idea takes requests (OPEN and FORMING), and incomplete profiles are sent to
`/onboarding?next=…`, which is where the existing flow completes a profile.
Rejected: a weighted numeric score, ranking or filtering the list by fit, and embedding or
LLM matching (see docs/INTERVIEW_NOTES.md §12).

## D-021 Notifications are written in the event's transaction and rendered at read time

F-13 adds one table, `Notification` (userId, type enum, ideaId?, teamId?, actorId?,
createdAt, readAt?), index (userId, readAt, createdAt), migration
`20261222215835_notifications`. Recipient, idea and team cascade on delete; the actor is
`SET NULL`, so a deleted account leaves "Someone asked to join …".
- **Same transaction.** `requestToJoin`, `acceptRequest`, `declineRequest`, `closeIdea`,
  `startTeam` and the first `submitDemo` call `notify(tx, rows)`
  (`src/server/services/notifications.ts`) with their own transaction client, after their
  writes. A refused action returns before writing anything, and a failed one rolls the
  notification back with the event. `notify` drops rows addressed to their own actor.
- **One decline path.** Auto-declines on accept, close and start all go through
  `declinePendingRequests(tx, where, …)` in `src/server/services/join-requests.ts`: it reads
  the pending rows, declines exactly those ids and notifies their requesters. Callers hold
  the Team row lock (which `requestToJoin` also takes), so the set cannot change in between.
  Lock order, permission rules and error results are unchanged.
- **Text at read time.** `src/server/queries/notifications.ts` builds the sentence from
  type + idea title + actor name/username (public fields only). Nothing user-written is
  copied, so a renamed idea or user never leaves a stale sentence.
- **Links.** Request received / declined → `/ideas/<id>`; accepted, team started and demo
  submitted → `/teams/<id>` (an accepted requester is now a member, so the team page is
  where they go next).
- **Reading and marking** take the user id from the session. `markNotificationRead` is a
  conditional `updateMany({ id, userId, readAt: null })`; when nothing changed and the row is
  not the caller's, it returns NOT_FOUND (the same as a missing id). Already read is a no-op.
- **Counts on page load only.** The header reads the unread count on each request; the
  mark-read actions revalidate from the root layout so the bell updates at once.
- **"First submit"** is the existing `team.status !== "SHIPPED"` branch of `submitDemo`
  (the same branch that sets `shippedAt`), so edits never notify.
Rejected: writing notifications after the commit or through an outbox table and worker
(either loses or delays rows, and needs a retry process for one INSERT that can simply join
the transaction); storing the rendered sentence (stale after renames, copies user text);
polling or websockets for a live count (F-13 is explicitly page-load only); email (a new
secret and outside service).
Known gaps, left: no index on `actorId`/`ideaId`/`teamId` (cascades scan the table; fine at
this size); no clean-up of old rows; the list is offset-paginated like the other lists.

## D-022 The owner dashboard reads existing data and reuses the existing actions

F-14 adds `/dashboard` ("My weekend") with no schema change. One query module,
`src/server/queries/dashboard.ts`, takes the viewer id from the session (never from the
URL) and filters every query by it; it selects only public fields of other users (name,
username, avatar), never emails, gate data or chat links. It runs a fixed number of
queries whatever the list sizes: filtered `_count` for pending requests and open slots,
one `groupBy` for tasks done, and one batched `getPendingRequesterFits` (added to
`src/server/queries/matching.ts`, same owner-worded fit as the idea page) instead of one
`getRequesterFits` per idea. State words come from `ideaAvailability` and
`teamDisplayStatus`, so the dashboard never disagrees with the idea and team pages. The
next-step sentence is a pure function (`src/lib/next-step.ts`) of status, goal, demo,
owner or member, unanswered confirmations and the injected clock. Caps (50 ideas, 50
teams, 100 pending requests, 50 own requests) are named in `src/config/dashboard.ts`;
above a cap the page says "and N more". Accept and Decline call the existing
`acceptRequestAction` / `declineRequestAction` (the buttons moved into a shared
`RequestDecision` component used by both pages); the actions now also revalidate
`/dashboard`, and a sent join request revalidates it too. `/dashboard` is protected the
same way as `/settings/profile` (proxy cookie check plus `requireUser`).
Rejected: a separate dashboard API route with client-side fetching (a second permission
surface and a loading waterfall for data the server already renders), and copying the
accept/decline logic into a dashboard action (two places to keep the lock and gate rules
in step).
Known gaps: lists are capped rather than paginated; a decided request disappears from the
dashboard instead of moving to a "decided" list (the idea page still shows it).

## D-023 Search is ILIKE inside `browseWhere`; the countdown is a pure server-side sentence

F-15. **Search.** `q` is parsed with the other browse filters (`src/lib/ideas-filters.ts`):
whitespace collapsed, cut to 80 characters (not rejected), first 5 words kept
(`SEARCH_MAX_LENGTH`, `SEARCH_MAX_WORDS` in `src/config/ideas.ts`). In `browseWhere` each
word becomes `title ILIKE %word% OR problem ILIKE %word% OR stack @> ARRAY[lower(word)]`
(wildcards escaped with `escapeLike`), and the words are ANDed. Stack tags are lower-cased
on every write (`normaliseStack`), so the lower-cased exact tag match is case-insensitive
and keeps the GIN(stack) operator, exactly like the `skill` filter (whose behaviour is
unchanged). Because the search is part of the same `where`, list, count and pages agree,
and the D-017 browse rule still applies. A tag is matched whole: "next" finds "next.js"
only through the title or problem; a multi-word tag ("react native") is not matched by
its words. No schema change: at this size a sequential scan over upcoming open ideas is
fine. **Countdown.** `weekendCountdown(weekendDate, now)` in `src/lib/countdown.ts`, called
with `deps.now()` on the server (the team page computes it in `getTeamPage` from the same
instant as `weekendOver`; `/ideas` pins one instant for the list and every card). Rules:
more than 24 h before Saturday 00:00 UTC "Starts in N days" (rounded up); 1–24 h "Starts
tomorrow"; under 1 h "Starts in less than an hour"; during "Weekend in progress: X left"
(time to Monday 00:00 UTC, rounded down, zero units dropped, under 1 h "less than an
hour"); from Monday 00:00 UTC "Ended today" / "Ended yesterday" / "Ended N days ago" by
UTC calendar day. "Starts today" from the F-15 sketch is never produced: in UTC the
weekend starts at the first instant of Saturday, so there is no "today" before it.
A closed idea shows no countdown unless it is "Ended …". A started team without a demo
also sees "Demo due in X (Monday 00:00 UTC)" until the weekend closes.
Rejected: a `tsvector` column with a GIN index now (needs a migration and stemming
decisions; the next step if the table grows), a `pg_trgm` index (also a migration),
case-insensitive substring match on tags via raw SQL `unnest` (leaves Prisma's typed
`where` and the GIN index for little gain), a ticking client clock (could disagree with
the server's rules and with the badge, needs hydration care), search-as-you-type (a
request per keystroke and focus/announcement problems; the GET form works without JS).

## D-024 GitHub webhook: one app secret, signature before parsing, matched by repository

*Superseded in part by D-034: each team now has its own webhook URL and secret.*

F-16 adds `POST /api/webhooks/github` and one table, `RepoEvent` (teamId, deliveryId,
type enum PING / PUSH / PULL_REQUEST_OPENED / PULL_REQUEST_MERGED / PULL_REQUEST_CLOSED,
actorLogin, branch?, commitCount?, commitMessage?, prNumber?, prTitle?, url?, occurredAt,
createdAt), unique `(deliveryId, teamId)`, index `(teamId, occurredAt)`, team FK cascade,
migration `20261222231925_repo_events` (with CHECKs: commitCount ≥ 0, prNumber > 0, url
`https://github.com/%`).
- **Order of checks** in the route: secret configured (503) → body ≤ 1 MB, by
  `Content-Length` and by counting streamed bytes (413) → `X-Hub-Signature-256` = HMAC
  SHA-256 of the raw bytes, `timingSafeEqual` on two 32-byte buffers (401) → event in
  `ping`/`push`/`pull_request` (204) → delivery id + JSON + Zod (400) → shown action?
  (tag pushes, branch deletions, PR actions other than opened/closed → 204) → repository
  match (202) → insert (201 new, 200 replay). Bodies are tiny JSON without internals.
- **One secret for the app**, `GITHUB_WEBHOOK_SECRET` (≥ 16 characters, else treated as
  unset). The owner page only knows whether it is set. The person running the server hands
  it to owners who connect a repository; it is never rendered or logged.
- **Matching**: `normaliseRepoUrl` (https, lowercase host and path, no `www.`, `.git`,
  trailing slash, query or fragment) on both the payload's `repository.html_url` and each
  candidate `Team.repoUrl`. SQL narrows candidates with a case-insensitive `contains` on
  the path; equality is decided in code on the normalised strings.
- **Shared repository / FORMING teams**: the event is stored once for *every* STARTED or
  SHIPPED team whose link matches (hence the unique key is `(deliveryId, teamId)`, not
  `deliveryId`). FORMING teams get nothing: they have not started their weekend, so
  activity there is not proof of the weekend's work, and a team cannot start collecting
  rows by merely typing someone else's repository link while forming. A delivery that
  matches only FORMING teams → 202. Simple, explainable, tested.
- **Replays**: `createMany(..., skipDuplicates: true)` = `INSERT … ON CONFLICT DO NOTHING`;
  0 inserted rows → 200 "duplicate". No read-then-write, so 5 concurrent identical
  deliveries leave one row (integration test).
- **What is stored**: sender login (GitHub pattern, ≤ 39, `[bot]` suffix allowed for app
  accounts such as dependabot), branch from `refs/heads/…` (≤ 255), commit count (capped at
  1000), first line of the *first* commit in `commits` (fallback `head_commit`, ≤ 200),
  PR number and title (≤ 200), compare/PR URL only if it is `https://github.com/…`. Control
  characters are dropped (PostgreSQL refuses NUL). `occurredAt` is the receive time:
  payload timestamps are author-controlled. The raw payload is never stored or logged.
- **Rendering**: a plain sentence built at read time (`describeRepoEvent`), React text only,
  links through the shared `ExternalLink` (https allow-list, `noopener noreferrer`).
- **Proxy**: its matcher already excludes `/api`, so the route gets no redirect, no
  session and no body buffering; a unit test pins that.
Rejected: per-team secrets (a secret per team to generate, store encrypted, show once and
rotate; more UI and more ways to leak for a weekend app — the repository match already
stops a holder of the app secret from writing into another team's list unless that team
saved the same repository); a GitHub App installation flow (OAuth installation,
private key, installation tokens: far more surface for a read-only activity list);
polling the GitHub API (needs a user token per team, rate limits, and delay); trusting
`repository.full_name` without a signature (anyone could post fake activity for any team).
Known gaps: no real GitHub delivery has been received (needs a public URL); no rate limit
on the route (bad signatures cost one HMAC each); no clean-up of old rows; a link changed
after events arrived keeps the old events.

## D-025 Live team page: an SSE stream of a version, `router.refresh()`, database polling

F-17 keeps an open team page up to date. `GET /api/teams/[id]/live`
(`src/app/api/teams/[id]/live/route.ts`, Node.js runtime, dynamic) answers with a
Server-Sent Events stream (SSE: one long HTTP response in which the server writes short
text events; the browser reads it with `EventSource`). No schema change, no new
dependency, no websocket, no external service.

- **Only a version goes through the stream.** The version is a 32-character hex string:
  the first part of a SHA-256 hash over a team "snapshot" (`teamLiveVersion` in
  `src/lib/live-version.ts`, a pure function). The browser does not read anything else
  from it. When the version changes, the client component
  (`src/components/teams/live-updates.tsx`) calls `router.refresh()`. The server then
  renders the page again with the normal queries, so every rule (for example "the chat
  link is for members only") works exactly as on a normal page load. Because no content
  is sent, the stream needs no permission rules beyond "the team exists"; the team page
  is public, so the stream is too. Nothing can be written through it.
- **The snapshot** (`getTeamLiveSnapshot` in `src/server/queries/live.ts`) is one SQL
  query: the team's status, goal, repository link, `updatedAt`, start and ship times and
  member count; count and newest time of members, progress updates and repo events;
  count, done count and newest time of tasks plus an md5 "fingerprint" over
  `id:done:assignee` of the team's tasks (tasks have no `updatedAt`, so this is how a tick
  or a reassignment is seen); and the demo's `updatedAt`. Each child table is read through
  its `teamId` index. The chat link is **not** read: a change to it moves
  `Team.updatedAt`, so its text never enters the hash input. (The spec says "links"; this
  is the one small difference.)
- **The stream** (`src/server/live/team-stream.ts`): first a `retry:` line and the
  current version, then a check every 3 seconds. The next check is planned only after the
  previous one has finished, so slow queries never pile up. A new `event: version` is sent
  only when the version changed. A comment line every 25 seconds keeps proxies from
  closing an idle connection. The stream ends itself after 5 minutes (the browser's
  `EventSource` reconnects on its own), when the team is gone, or when a check fails.
  On any end, on the request's abort signal (the browser left) and on cancel, all three
  timers and the abort listener are released. A failed check is logged as
  `[live:team] … <team id> <error name> <code>`: never the error message, never team
  content. Headers: `text/event-stream`, `Cache-Control: no-store, no-transform` (the
  `no-transform` also stops response compression, which would hold events back),
  `X-Accel-Buffering: no`.
- **Input.** The id is checked with Zod (1–64 characters, letters, digits, `_` and `-`).
  A malformed id and an unknown team both get a 404 JSON answer and no stream.
- **Limits** are named constants in `src/config/live.ts` (`LIVE_STREAM_LIMITS`). The
  handler is built by `createTeamLiveHandler({ limits, loadVersion })`, so tests inject
  intervals of milliseconds and a counting or failing version loader.
- **Client.** The connection logic is a plain module (`src/lib/team-live-client.ts`,
  unit-tested with a fake `EventSource`). It ignores the first version (that is the page
  it already has), refreshes on a different one, ignores anything that is not 32 hex
  characters, closes the stream while the tab is hidden and opens it again when the tab is
  visible (a change made meanwhile then refreshes once). If the browser gives up on a
  stream (an error answer, which `EventSource` does not retry), it opens a new one after
  30 seconds. The page does not render the component once the weekend is over, so no
  stream is opened then. The component renders nothing until JavaScript runs, so the page
  without JavaScript is unchanged. Words, not only colour: "Live", "Reconnecting…",
  "Connecting…", "Paused while this tab is hidden"; a polite `role="status"` line says
  "Updated just now" for 30 seconds after a refresh. No animation. `router.refresh()`
  keeps client state, so focus and text typed into a form stay (checked in Playwright).

Why polling the database and not PostgreSQL `LISTEN/NOTIFY`: polling needs no trigger, no
extra long-lived database connection per server process, and no code in every write path.
It is easy to test and to explain. The cost is one small indexed query per open page
every 3 seconds: 20 open pages are about 7 queries per second. With many viewers the next
step is one shared poller per server process (one query per team, not per page), then
`LISTEN/NOTIFY` (or a message broker when there is more than one server process).

Why SSE and not a websocket: the data goes one way only (server → browser), SSE is plain
HTTP that route handlers can return directly, and `EventSource` reconnects by itself. A
websocket would need a separate server.

Why a version and `router.refresh()` and not sending the changed rows: sending content
would need its own permission rules (chat link, signed-out visitors) and its own client
rendering, which could drift from the page. A refresh re-uses the page exactly.

Known limits: each open page holds one HTTP connection and one timer on the server;
serverless hosts may cut long responses earlier than 5 minutes (the browser reconnects).
A change to a member's profile (name, picture) does not change the version. Two changes
inside the same 3 seconds give one refresh. Not measured under real load.

Changed by D-029: a stream now ends after 50 seconds, the page reconnects by itself (not
`EventSource`), and it polls when streams do not work.


## D-026 A missed weekend is refused on the server and moved by the owner (F-18)
An idea is "missed" when it is OPEN, its team is still FORMING and its weekend is over
(`isWeekendOver`, Monday 00:00 UTC, the same rule as everywhere else). `isMissed` in
`src/lib/missed-weekend.ts` combines the three; it does not define the time again.

- **Refusals.** `requestToJoin`, `acceptRequest` and `startTeam` answer with the new error
  code `WEEKEND_OVER`. The check is inside each locked transaction and uses `deps.now()`.
  Task and update writes after the weekend keep their older code (`RULE_VIOLATION`).
  Declining a request still works on a missed idea.
- **Moving.** `rescheduleIdea` takes only an idea id. It locks the Team row, reads the state
  again and sets the date to `nextSaturday(now)`: strictly after today, so on a Saturday it
  is the Saturday one week later. The idea form has the same rule. A second call that
  waited for the lock sees the new date and is refused, so the date moves once.
- **Who is told.** One `IDEA_RESCHEDULED` notification per member and per pending requester,
  in the same transaction, none for the owner. The enum value is one migration
  (`20261223021307_idea_rescheduled`). Notification text is built when it is read (D-021),
  so an old notification shows the idea's date as it is now, not the date it had then.
- **Browse needed no change.** It already lists only Saturdays from today on, and a weekend
  that is over always has an earlier Saturday. Tests now hold this in place.
- **Shared lock module.** `join-requests.ts` was over 400 lines. The Team row lock and the
  database error translation moved, unchanged, to `src/server/services/team-lock.ts`.

Rejected: moving missed ideas automatically (the team may not be free next weekend);
letting the owner pick a date here (the edit form already does that); closing missed ideas
with a scheduled job (it needs a scheduler, and it loses the team).

Known limits: the owner can also change the date of a missed idea in the edit form, and
that path sends no notification. The Accept button is still shown on a missed idea; the
server refuses with a plain message.

## D-027 Unknown ids answer a real 404: the lookup runs before streaming starts
Unknown team, demo, idea and profile ids showed the not-found page with HTTP 200. A
`loading.tsx` is a `<Suspense>` boundary around everything below it. As soon as Next sends
its fallback, the status is fixed at 200, and `notFound()` in the page comes too late
(`node_modules/next/dist/docs/app/api-reference/file-conventions/loading.md`, "Status
codes"). Each of these pages was below two boundaries or more: the root `loading.tsx`,
those of `/ideas` and `/demos`, and usually its own.

- **No boundary above the check.** The root, `/ideas` and `/demos` loading files moved, with
  their page, into route groups: `(home)`, `ideas/(browse)`, `demos/(gallery)`. URLs did
  not change. `/signin` and `/ideas/new` re-export the skeleton they had before.
- **The check is a layout.** A `loading.tsx` does not wrap the `layout.tsx` next to it. So
  `[id]/(found)/layout.tsx` looks the id up, calls `notFound()`, and only then does
  `[id]/(found)/loading.tsx` stream. The group is needed because `notFound()` in a layout
  renders the `not-found.tsx` of the segment above it, which is `[id]/not-found.tsx`.
- **Small queries.** `teamExists`, `ideaExists` and `isPublicDemo` select only the id.
  `isPublicDemo` uses the same filter as the gallery, so a demo that has not shipped
  answers exactly like an unknown one. Profiles reuse `getPublicProfile` (one query per
  request). The pages keep their own `notFound()` for a row deleted between the two reads.
- **Malformed ids stop before the database.** `/teams/%00` reached PostgreSQL, which refuses a
  NUL byte: the visitor got a 404, but the server logged a Prisma error each time.
  `isPlausibleId` (`src/lib/record-id.ts`, 1–64 characters of `[A-Za-z0-9_-]`, the rule the
  live route already had) now guards the checks and the page queries.
- **`revalidatePath` with a type needs the group:** `revalidatePath("/ideas/[id]/(found)", "page")`.
  A path without it does nothing and gives no error, so a unit test checks that each one exists.
- **Editing an idea** has its own layout, which checks sign-in and ownership together. An
  unknown idea and someone else's idea both answer 404, so the status tells nobody which
  one it was. A signed-out visitor goes to sign-in for both.

Rejected: removing the loading files (no skeleton for ids that exist); looking the id up in
`src/proxy.ts` (the Next docs allow it, but it puts database access and the demo visibility
rule in a second place, for every request); awaiting the lookup in the page with an inner
`<Suspense>` (no skeleton to prefetch, so a click on a link waits for the page's first query).

Known limits: one more primary-key query per page view, also when a link to such a page is
prefetched. The first byte waits for it. The redirect from `/u/Octo` to `/u/octo` still
happens in the page, after streaming starts, so it is done by the browser and not with a 308.

New rule: do not add a `loading.tsx` at the root, in `ideas/`, `demos/`, `teams/` or `u/`,
or directly in one of the `[id]` folders. `tests/e2e/not-found-status.spec.ts` fails if one
comes back.

## D-028 Every service that writes to a team or its idea uses the same lock timeout
`closeIdea` locked the Team row with its own SQL and no `lock_timeout`, so behind a stuck
transaction it waited until that transaction ended. It now goes through `lockTeam` with
`TEAM_LOCK_TX_OPTIONS`, like accept and `startTeam`: after 5 seconds (`JOIN_TX.lockTimeoutMs`)
it returns `CONFLICT` "Someone else is updating this team right now. Please try again.",
nothing is changed, and the existing close form shows that message.

- **Same gap, same fix.** `updateIdea` (it shares `loadForOwnerChange` with close),
  `submitDemo` (its own `FOR UPDATE`) and `updateTeamSettings` (a bare `UPDATE "Team"`,
  which waits for the same row lock) had no timeout either. All three now use the helper.
  `rescheduleIdea`, `requestToJoin`, `declineRequest`, accept and start already did.
- **Lock order** is Team row, then Idea, then child rows, in every service. `lockTeam` sets
  the timeout for the whole transaction, so a wait on the Idea row ends the same way.
- **One side effect.** Constraint errors and `JoinAbort` in these four services are now
  translated by `translateOrThrow` too, instead of reaching the caller as a thrown error.

Evidence: tests/integration/team-lock-timeout.test.ts holds the row from a second connection
for longer than the timeout, then repeats the call once the row is free.

Rejected: setting `lock_timeout` on the database role (migrations and the seed would get it
too, and it is not visible in the code); a second helper that locks by idea id (two copies of the lock SQL to keep equal, to
save one indexed read).

Known limits: inserts that point to a team (tasks, progress updates, participation
confirmations, webhook events) take a key-share lock on the Team row through the foreign
key. They also wait while the row is locked, and they have no lock timeout.

Correction (D-031): this record first also rejected a timeout on the connection because
"migrations and the seed would get it too". That was wrong for the app's pool: both build
their own client and never use `src/server/db.ts`. The pool now has a `lock_timeout`, which
also covers what was a known limit here: inserts that point to a team (tasks, progress
updates, participation confirmations, webhook events) wait for a key-share lock on the Team
row, and now return the same CONFLICT.

Correction (lock follow-ups): two gaps were left.
- **Permission before the lock.** `closeIdea`, `updateIdea` and `submitDemo` locked the Team row
  first and only then checked the caller, so any signed-in user could queue on a team they may
  never change, and got a slow CONFLICT instead of FORBIDDEN. All three now read the owner (or
  membership) first, without a lock, and answer FORBIDDEN or NOT_FOUND at once, as `startTeam`,
  `rescheduleIdea`, accept and decline already did. The check under the lock stays and decides.
- **Task changes.** `toggleTask` and `assignTask` update an existing task and were not wrapped
  in `translateOrThrow`, so a lock or statement timeout reached the user as a 500. They now
  return the same CONFLICT, and it is logged the same way.

Evidence: tests/integration/owner-check-before-lock.test.ts and team-lock-timeout.test.ts.

## D-029 Live streams are capped per viewer, end after 50 seconds, and fall back to polling
D-025 left two gaps: nothing limited how many streams one client opens, and a host that cuts
long responses left the page reconnecting forever.

- **Cap.** `LIVE_OPEN_STREAM_CAPS` in `src/config/live.ts`: 4 open streams per signed-in user
  (over all teams), 20 per network address for signed-out viewers (the team page is public,
  so they get the stream too). A browser opens at most 6 connections to one HTTP/1.1 host,
  so 4 leaves room for normal requests; hidden tabs hold no stream. An address can be a whole
  school or office, so its cap is higher. The user id comes from the encrypted session cookie
  in the request (`src/server/live/viewer.ts`), without a database read: it picks a counter
  and gives no access. How the address is read, which proxies are trusted and why IPv6 counts
  per /64 is in D-030: one helper (`src/lib/client-ip.ts`) serves every limit. The stream
  counter keeps an address only while a stream is open; addresses are not logged.
- **Over the cap: 429 with `Retry-After: 120`.** The page then polls and shows no error.
  The slot is taken before the version query, so a client looping over its cap costs no
  database work.
- **No leaked slots.** The slot is freed by the stream's `release()`, which runs once for the
  time limit, disconnect, cancel, a failed check, a missing team and a failed write. When the
  first version answers 404 or 500 no stream starts and the handler frees the slot. A `HEAD`
  request gets headers only and takes no slot. Once a stream has started, the
  time limit frees its slot after 50 seconds at the latest.
- **Lifetime.** The server ends a stream after 50 seconds (was 5 minutes), below the 60
  seconds where many hosts and proxies cut. The route also exports `maxDuration = 60` for
  hosts that read it.
- **Polling answer.** `GET /api/teams/[id]/live/version` returns `{ "version": "…" }`. Both
  routes use the same function for the access rule (the team exists; the page is public).
  No team content, nothing writable. How often one viewer may ask is limited in D-030.
- **Client** (`LIVE_CLIENT_TIMING`). The page closes a broken stream itself, because
  `EventSource` retries without backoff and never gives up. After a stream that lived 20
  seconds or more it reconnects after 1 second. Failed streams (no answer, error answer, cut
  before 20 seconds) wait 1, then 2 seconds; after the third in a row the page polls at once
  and then every 10 seconds. A stream that delivers nothing for 10 seconds goes to polling
  directly: a proxy is holding it back. A stream still open after 65 seconds is dead and is
  replaced. While polling, a stream is tried every 2 minutes; polling stops only when that
  stream delivers a version. A hidden tab has no stream, no polls and no timers; the time of
  the next stream try is kept, and a stream that was healthy when the tab was hidden clears
  the failure count.
- **Spread.** Reconnects, polls and stream retries are each moved by up to 20 % either way, at
  random. Without it a deploy, which cuts every stream at once, would leave all pages asking
  in step from then on.
- **Browsers.** A poll joins its timeout and the page's stop signal by hand, because
  `AbortSignal.any` is newer than the oldest browsers Next.js supports (Chrome 111, Safari 16.4).
- **Status line.** "Checking for updates every 10 seconds" only after a poll has succeeded;
  "Reconnecting…" while polls fail; the browser console names the error once per outage.
  After a stream that ended normally the line stays "Live" while the next one opens, for at
  most 3 seconds or until that one fails; otherwise it would flicker every 50 seconds.

**The cap is per server process.** The counter is a map in memory. With several instances, or
on a serverless host, each one counts for itself: a user can hold up to 4 streams on each, and
a restart sets the count to zero. It protects one process from one client; it is not a global
limit. That would need a shared store.

Rejected: closing the oldest stream instead of refusing the new one (the closed page
reconnects and pushes out another, forever); a shared counter in Redis or a table (a new
dependency or a write per stream, for a soft limit); polling only (news after 10 seconds
instead of 3); one route with a `?mode=` switch (a cached or misread parameter would change the
content type; two addresses are clearer).

Known limits: the signed-out cap depends on the trusted proxy setting (D-030). Without such a
proxy a client can avoid the cap, or write someone else's address and use up that address's 20
slots on purpose; those visitors poll instead. An IPv6 client with more
than a /64 (some providers give a /56) still gets one cap per /64. A change made after the page was
rendered but before the first version arrived is not seen until the next change; when streams fail from
the start that gap is about 3 seconds, or 10 when a proxy holds the stream back. Not tested
on a real host that cuts connections.

## D-030 Rate limits: a fixed window per key, in PostgreSQL, and in memory for the live page

Sign-in, posting ideas, join requests, GitHub checks, team updates and tasks, the webhook and
the live routes are limited. The audit of every entry point is in
`docs/notes/22-rate-limiting.md`.

- **Store: one PostgreSQL table** (`RateLimit`: key, count, expiresAt; migration
  `20261224010000_rate_limit`). It is the only shared store the app has, so the limits hold
  across several instances and on serverless hosts. The decision is one `INSERT … ON CONFLICT
  DO UPDATE … WHERE … RETURNING` statement; PostgreSQL's row lock makes it atomic.
- **A refused call is not free in PostgreSQL**: `ON CONFLICT DO UPDATE` locks the row even when
  its `WHERE` is false. So each process remembers up to 10,000 refused keys until their window
  ends and asks the database once per full window: a flood from a refused key costs no
  connection. The database still makes every first decision, so the shared limit is unchanged.
  Deleting a row by hand does not unblock a key in a running process; a restart does.
- **Window: fixed, starting at the key's first call.** One row per key and one simple rule to
  explain. Its weakness: a client that waits for the edge can make up to twice the limit in a
  short time. The limits are set to stop loops, not to share capacity exactly, so that is
  acceptable. A sliding window needs one row per call, or two counters and an estimate.
- **Clean-up:** when a call starts a new window (the only time a row can be added), up to 20
  ended windows are deleted through the `expiresAt` index with `SKIP LOCKED`. No scheduler.
- **Numbers** (`src/config/rate-limits.ts`): sign-in start 300 and callback 300 per 10 minutes
  per address. At an event, 200 to 300 people can start in the same ten minutes behind one
  address; 60 would have locked most of them out. 300 is still only one GitHub sign-in every
  two seconds; ideas 10, join requests 20, gate re-checks 10, other GitHub checks 10, team
  updates 30 and tasks 60 per hour per user (a team may type in its whole plan at once);
  webhook 300 per minute per address.
- **Where.** Per-user limits are in the services: after the session check, so signed-out
  traffic cannot use up a user's budget; after validation, so typing mistakes cost nothing; and
  before the gate, which may call GitHub. The re-check keeps its cooldown. The cooldown reads
  and then writes, so parallel clicks can pass it; the new limit is atomic. Team updates and
  tasks check membership first, so strangers are refused without a write.
- **GitHub checks nobody asked for with the button** (`gate-check`). `/ideas/new`, posting and
  joining check the gate too when the stored result is old. A stored ERROR was never reused, so
  every load of `/ideas/new` called GitHub again. Now an ERROR is reused for 60 seconds, and
  `checkGate` spends a budget of 10 an hour before it asks GitHub, so parallel requests stop
  too. It is not the button's budget: loading pages must not use that up. The check after
  sign-in is forced and has only the sign-in limits.
- **The live page counts in memory** (`createMemoryRateLimiter`, the same interface and guard).
  Opening a stream: 30 per minute per user, 150 per address. Polling: 60 per minute per user,
  300 per address. Both are checked before the query and before a stream slot is taken. A
  streaming page opens about 1.2 streams a minute and a polling page asks 6 times. In
  PostgreSQL that would add 1.2 or 6 writes a minute for each open page, about 100 a second for
  1,000 polling pages. The check would then cost more than the one small read it protects. In
  memory it adds no database work. The limits leave room for 8 polling windows of one user and
  40 pages behind one address, even at the fastest the client ever asks. Memory is bounded:
  ended windows are dropped, and past 10,000 keys the oldest goes first. Users and addresses
  have separate maps, so signed-out traffic cannot push out a signed-in user's counter. **It
  does not protect** against load spread over instances: each process counts for itself, so the
  real limit is multiplied by their number, and on a serverless host it may hardly apply. A
  restart clears it. A client with more than 10,000 addresses (one IPv6 /48 has 65,536 /64
  networks) can push out the counts of other signed-out viewers. That is acceptable for a cheap
  read; the limits that guard writes and calls to GitHub stay in PostgreSQL.
- **Unsubscribe links: only wrong tokens count**, 60 per 10 minutes per address, for
  `POST /api/unsubscribe` (429) and the `/unsubscribe` page together (the page shows the message;
  a page cannot set the status). A valid token is never counted or refused, even when its address
  has used up the budget, because mail scanners open links and unsubscribing must always work.
  Counted in memory: a wrong token costs one HMAC and no database read, so a counter in
  PostgreSQL would give a flood the database work it does not have now. It does not make guessing
  harder in practice (the signature is 256 bits); it stops loops.
- **Sign-in has two doors.** The forms call Auth.js inside the server action, and `/api/auth/*`
  calls it over HTTP. Both use the same rules, so going around the form does not help. The test
  sign-in has its own rule (3000 per 10 minutes). It is used only while `isTestLoginEnabled()`
  is true, which is never in production. There is no switch that turns rate limiting off.
- **Only sign-in requests with the cookie Auth.js needs are counted**: PKCE for the callback,
  CSRF for the start. Otherwise any website could hold 60 images of our callback address and
  use up the budget of everybody behind its visitor's address. The cookies are `SameSite=Lax`
  (@auth/core 0.41, checked in a browser test), so images and forms on other sites do not carry
  them. Without them Auth.js refuses before it calls GitHub or the database. The price: these
  refused requests are not limited, and Auth.js logs a line for each. Limit them at the host.
- **Webhook: per address, before anything else**, also before the body is read. There is no
  limit shared by all senders, because anyone could use it up and lock GitHub out. GitHub does
  not send a failed delivery again by itself, so the number is high.
- **Client address:** the last `TRUSTED_PROXY_HOPS` entries of `X-Forwarded-For` (default 1)
  were written by our own proxies, and the first of those is the client. Anything before them
  was sent by the client and is ignored. IPv6 is cut to its /64 network. **This assumes the app
  can only be reached through that proxy.** Next.js fills the header from the socket only when
  it is missing, so a client that connects directly can write any address. Too few hops, or a
  proxy that sets no header, makes all visitors share one budget. An invalid value is an error at start-up instead of quietly
  meaning 1: Next.js keeps the process running but answers 500 to everything, `/health/live`
  included, so the host sees a failed deploy; a valid but wrong number cannot be detected
  and shows only in the log.
- **Addresses are stored as an HMAC**, so neither the table nor a backup holds one. The key is
  derived from `AUTH_SECRET` (HKDF, with its own info string). A plain hash would not help: all
  4 billion IPv4 addresses can be tried. Changing `AUTH_SECRET` gives every address a new,
  empty window; the old rows end and are deleted as usual.
- **Log lines** name the rule only, never an address or a user id: "refusing calls" (`warn`)
  and "check failed" (`error`), at most one of each per rule per minute and process, with the
  number left out (`skipped`). A line per request would be the flood itself. An operator who
  sees `sign-in-start` refusing on a quiet day should check `TRUSTED_PROXY_HOPS` first.
- **`/health` and `/health/live` are not limited.** `/health/live` does no work. All `/health`
  probes share one query, so a flood holds one connection and logs one line a minute (D-031). A
  counter in PostgreSQL would cost more than that `SELECT 1` and fail with the database it
  reports on. Any limit could also answer a load balancer with 429, which it reads as "this
  instance is down": a stranger sharing or faking its address could take the app offline. Limit
  these at the host if needed, or keep them off the public network.
- **When the limiter fails** (logged with the Prisma code and SQLSTATE). A timeout counts as a
  failure too: 5 seconds for the row lock, 12 for the statement or a connection (D-031):
  sign-in, the webhook and the live routes stay open. OAuth and the signature still protect
  sign-in and the webhook, and closing them would lock everybody out or lose deliveries. An
  open team page must keep updating. Ideas, join requests, re-checks, updates and tasks are
  refused with a general message: they need the same database, and they write rows or call
  GitHub.

Rejected: counters in process memory for everything (each instance counts alone and forgets on
restart); Redis or a hosted limiter (new infrastructure); limiting in `src/proxy.ts` (it does
not run for `/api`, does not know the user, and would add a query to every page); an
environment flag to switch limits off for tests (it could be switched on in production).

Known limits: except on the live routes, every counted call costs one small database write, and
calls with the same key wait for each other's row lock. A large flood must be stopped at the
host or CDN. Ended rows stay until a later call starts a new window, on a quiet site for a long
time; they hold user ids and address HMACs. Window ends come from each app server's clock, so
with several servers those clocks must agree (NTP); a server that is a minute off ends windows
a minute early or late. While the database hangs, a call can wait up to 12 seconds for the
limiter before the rule above applies, and then wait again for its own query. GitHub gives up
on a delivery after 10 seconds, so that delivery is lost until someone sends it again.

## D-031 Health endpoints, a small redacting logger, and dumps with `pg_dump`
**Health.** `GET /health` runs `SELECT 1` through the app's own Prisma client and answers 200
or 503 within 2 seconds (`src/config/health.ts`). It is public, so the body holds only the
status, ok/fail per check and a timestamp; the reason goes to the log. Never cached. All
probes share one running query and none starts another before it has ended, so `/health`
holds at most one pooled connection. The connection limits below end a hung query, so after
a hang the endpoint can need up to 26 seconds (12 for a connection, 14 for the query) to say
"ok" again. The log gets a line when the state changes, and one a minute while it fails.

`GET /health/live` never touches the database. A host that *restarts* instances on a failed
check must use this one: with `/health`, a database outage would restart every healthy
instance. Load balancers and uptime monitors use `/health`.

**Connection limits** (`src/config/database.ts`, for the whole app). pg waits for ever by
default: for a free connection, a lock, or a network that is gone.

| Limit | Value | Why |
|---|---|---|
| `lock_timeout` | 5 s | The value `lockTeam` sets per transaction (D-028); SQLSTATE 55P03 |
| `statement_timeout` | 12 s | Above two lock waits: a queued `FOR UPDATE` waits for its turn, then for the holder, up to 5 s each. SQLSTATE 57014, also answered with "try again" by `translateOrThrow` |
| `query_timeout` (client) | 14 s | Only when the server or network is silent; pg drops the connection |
| `idle_in_transaction_session_timeout` | 20 s | Above Prisma's own 15 s limit; frees locks of a dead process |
| `connectionTimeoutMillis` | 12 s | Above Prisma's 10 s `maxWait`, so transactions still get P2028 |

The three server settings are sent when the connection starts. **PgBouncer-style poolers
refuse unknown start-up settings** unless told to ignore them, and in transaction mode would
ignore them anyway: use the host's direct connection URL for `DATABASE_URL`, or test the
pooled one first. Migrations and the seed build their own client and are not affected.

`translateOrThrow` turns a database error into "try again" or "just filled" for the user. It
now also logs each one at `warn` with the Prisma code, SQLSTATE and constraint, never a row
value: otherwise an exhausted pool would look like "someone else is updating this team" to
everybody and leave no trace.

**Logger.** `src/lib/logger.ts`: levels, `LOG_LEVEL` (default `info`), one JSON object per
line in production (`time`, `level`, `scope`, `message`, `fields`), a readable line
elsewhere. ESLint `no-console` covers `src/` except that file. It is not `server-only`
because the browser side of the live stream logs one warning through it.

**What is redacted** (`src/lib/log-redact.ts`), in two ways:
- by field name: cookies, authorization, tokens, secrets, passwords, sessions, signatures,
  emails, bodies, payloads, API and access keys;
- by value, in every string including error messages, error names and field names: the exact
  values of the secret environment variables and the password inside a database URL, URLs
  with credentials (also URL-encoded), GitHub tokens, Bearer/Basic values, JWTs, Auth.js
  cookies, `sha256=` signatures, `access_token` and similar as `name=value` or JSON, OAuth
  `code=`/`state=`, email addresses.

The development format escapes control characters, so a value cannot fake a second line.

Errors keep name, message, code, stack frames and an `Error` cause, nothing else. Prisma
messages keep only their last paragraph, because the text before it quotes the query's
arguments. Objects with a class (`Request`, `Headers`) are logged as their class name.

**Where lines come from.** Webhook deliveries (accepted, or refused with the reason), failed
sign-ins (the Auth.js `logger` option), failed gate checks, caught service errors, and
everything uncaught through `onRequestError` in `src/instrumentation.ts`, without the query
string or headers. Webhook, live stream and health lines carry a `requestId`: the host's
`x-request-id` when it is a plain short token, else a new UUID. Server actions have none: it
would need the proxy to set a header for every page.

**Backups.** `scripts/backup.sh` and `scripts/restore.sh` wrap `pg_dump`/`pg_restore`; see
`docs/BACKUP.md`. They read `BACKUP_DATABASE_URL` and `RESTORE_DATABASE_URL`, not
`DATABASE_URL`, so an exported app variable can never become the target of a restore. Both
refuse client tools whose major version is not the server's: pg_restore 17 and newer send
`transaction_timeout`, which PostgreSQL 16 rejects (this failed on CI, where the runner has
version 18), and a newer pg_dump writes files that pg_restore 16 cannot read. Both read the
whole dump once, because `pg_restore --list` only looks at the start of the file.

Rejected: pino or winston (a dependency, worker-thread transports and bundler settings for
what is under 200 lines here); logging every request (the host already does); a separate
connection for the health check (it would say "ok" while the app's own pool is unusable);
wrapping `console` globally (it would change what libraries print).

Known limits: **Next.js also prints uncaught errors itself**, as plain text and without our
redaction, next to our JSON line; there is no supported way to switch that off. For a
Prisma validation error (a wrong type reaching Prisma, so a bug in our own code) that text
quotes the query's arguments. `errorFormat: "minimal"` does not help: it is already Prisma's
default in production, and in 7.10 it still prints them. Our own line leaves them out. Redaction by
pattern cannot recognise a secret with no known shape, or a user's text quoted in a database
error, nor a database password shorter than 8 characters. In production builds, class names inside minified code are shortened (`"name":"w"`), so
Auth.js errors also log their `type`. A refused webhook costs one log line per request, up to
the limit per address in D-030.

## D-032 Playwright also runs on a production build; the test sign-in is a build-time choice

**The hole this closed.** D-006 read `NODE_ENV` at runtime. `next start` accepts a
`NODE_ENV` that is already set and only prints a warning, so a normal production build
started with `NODE_ENV=development` and `ENABLE_TEST_LOGIN=true` did show and accept the
test sign-in (reproduced before the change). Now the environment cannot do that.

**How the kind of build is fixed.** `next.config.ts` works out `development`, `e2e` or
`production` from the Next.js phase and passes it through the `env` config option, which
replaces the expression `process.env.APP_BUILD_KIND` with a literal in the compiled code.
`src/config/e2e-build.ts` reads it once; an unknown or missing value means `production`.
`isTestLoginEnabled()` and `githubApiMode()` in `src/config/env.ts` both depend on it.

| Build | Command | Output | Test sign-in and mock GitHub |
|---|---|---|---|
| development | `pnpm dev` | `.next/dev` | when switched on, `NODE_ENV` is not `production` and the database name passes the rule below |
| e2e | `pnpm build:e2e` | `.next-e2e` | when switched on **and** the runtime guards below hold |
| production | `pnpm build` | `.next` | never |

**The guards.** Several, so that one mistake is not enough:
1. The value is compiled in. No runtime variable is read to decide it.
2. `pnpm build` and `pnpm start` clear `E2E_BUILD`, so a value left in the environment or in
   `.env` does not change them.
3. The e2e build has its own directory. A plain `next start` never serves it.
4. `next build` and `next start` stop with an error for an e2e build unless the database
   name passes the seed's rule (now shared, `src/config/test-database.ts`), the database
   server is on this machine, and the `AUTH_URL` host is `localhost` or `127.0.0.1`. A URL
   whose query changes the target (`?host=`, `?port=`, `?db=`) is refused, because its path
   is then not what the driver opens. `register()` in `src/instrumentation.ts` repeats the
   check from the compiled kind: e2e files copied over `.next` and started with plain
   `pnpm start` on a real database answer every request with an error.
5. The same checks run again each time the code asks whether the test sign-in or mock
   GitHub is on.
6. `pnpm start:e2e` (also used by Playwright) listens on `localhost` only. **The `AUTH_URL`
   check does not prevent public exposure**: it reads a setting, not who can connect. Before
   this, `next start` listened on every address and another machine could sign in.
7. Every page of an e2e build shows "Test build with a test sign-in. Do not deploy."

**Development.** `next dev` had no database check: with the test sign-in on and
`DATABASE_URL` pointing at a real database, anyone on the network could sign in as a real
user and overwrite that user's gate result. The test sign-in and mock GitHub now also need
a database name that passes the rule. Otherwise they are off, the server still starts, and
one log line says why. `AUTH_URL` and the database host are not checked, so a phone on the
same network can still use the dev server.

**Email.** The e2e build has no email sender, like a normal production build (D-033). The
browser tests accept that, so nothing was added for it.

**What is left in a normal build.** Each piece of test-only code stands behind a direct
comparison with `process.env.APP_BUILD_KIND`. That becomes a comparison of two literals, so
the compiler drops the branch.

| Piece | Server files | Browser files | Why it cannot be used |
|---|---|---|---|
| Sign-in form (`test-sign-in-fields.tsx`) | removed | removed | not there |
| Credentials provider (`testLoginProvider`) | removed | never | not there; the callback URL answers with an Auth.js error |
| Mock GitHub client | removed | never | not there |
| Test build banner | removed | removed | not there |
| `testSignIn` server action | present; its whole body is `return { message: "Test sign-in is disabled." }` | its id is not there | a call by id gets that message (probed) |
| `TestSignInForm` wrapper | present, returns `null` | never | nothing to show |
| `src/server/auth/test-login.ts` (input schema, `upsertTestUser`) | present | never | nothing calls it: both callers were removed |
| `/dev/gate-preview` page | present | shared gate panel only | `isTestLoginEnabled()` is always false, so it answers HTTP 404 (probed) |
| `isTestLoginEnabled`, `githubApiMode` | present | never | the build kind they compare is the literal `production` |

`test-login.ts` stays because the profile page uses its username pattern and both sign-in
files import it. Removing it would mean loading it on demand in the sign-in code, for no
gain in safety. The action stays because Next.js registers every export of a
`"use server"` file.

**Proof.** `pnpm check:prod-guards` builds normally with every related variable set to its
most permissive value, searches the compiled files for one distinctive text of each removed
piece, serves that build under three `NODE_ENV` values and attacks it: the
form, the provider list, the credentials callback, the server action called directly,
`/dev/gate-preview` (must be HTTP 404), and the gate re-check (to detect mock GitHub). None of it may be
counted by the generous `test-sign-in` rate limit (D-030). It then checks the refusals in
guard 4. When `.next-e2e` exists it runs the same probes there, where all of
them must succeed; otherwise a broken probe would look like a pass. On CI a missing
`.next-e2e` is a failure. It also checks that the e2e server does not answer on the
machine's LAN address, while a normal server does.

Rejected:
- *A runtime flag such as `ALLOW_TEST_LOGIN_IN_PRODUCTION`.* One wrong variable on a real
  deployment would let anyone sign in as anyone.
- *Only the runtime checks (database name, local URL).* They depend on what a deployer
  names things, so they are the second line, not the first.
- *`next start` with `NODE_ENV=test`.* It needs the runtime `NODE_ENV` check, which is the
  hole above, and it does not test what is deployed.
- *Creating session cookies in the tests instead of signing in.* It would leave the
  sign-in path untested and need every spec to change.

The e2e build has its own `tsconfig.e2e.json`. With one shared file, the route types of an
old `.next-e2e` made the normal `pnpm build` fail after pages moved (found when D-027 was
merged in).

Known limits: a publicly exposed `next dev` is still unsafe: with the test sign-in on,
anyone who can reach it can sign in as any user of that development database. Running
`next start` by hand with `E2E_BUILD=true` and without `-H localhost` listens on every
address; use `pnpm start:e2e`. Someone who runs `next build` directly with `E2E_BUILD=true`, a test-named
database and a localhost `AUTH_URL` gets an e2e build; that is what the script does.

## D-033 Join-request emails: sent after the commit through one interface, with signed unsubscribe links

Join request received, accepted and declined are emailed as well as notified in the app.

- **Interface.** `EmailSender` (`src/server/email/sender.ts`) has one method, `send(message)`,
  and reaches the services as `deps.email`. `createEmailSender()` chooses it from
  `EMAIL_PROVIDER`. Only the console sender exists; it writes a preview to the server log
  (D-031) line by line, with the address masked. The logger hides the unsubscribe token there, and
  that was kept: a way around the redaction is not worth a link to click in development. No
  provider package was added.
- **Production without a provider.** `deps.email` is null: emails are skipped and one warning is
  logged per process. The console sender is refused there, because it would look like working
  email and it prints message bodies; it also throws if it is ever run in production. An unknown provider name is also treated as "none".
- **Who is emailed.** Exactly the users whose rows `notify()` writes for these three types. The
  services put the same rows in a queue inside the transaction (`withRequestEmails` in
  `src/server/email/request-emails.ts`). So bulk declines (role filled, idea closed, team
  started) are emailed: the requester is waiting for an answer and it does not matter to them
  which button caused it. There is one decline text, and it names those reasons.
- **After the commit, best effort.** When the transaction has committed and returned ok,
  `deps.defer` runs the sending with Next's `after()`, once the response is sent. The address and
  the setting are read at that moment. Messages go one at a time; a failure is logged (event,
  user id, error name, never the address) and the next one still goes. A send that has not
  finished after 10 seconds (`SEND_TIMEOUT_MS`) counts as failed, so a provider that hangs cannot
  hold up the rest. It is not cancelled, so it may still arrive.
- **What can be lost.** If the process dies, is redeployed or reaches its time limit between the
  commit and the send, or if the provider fails, that email is never sent. There is no retry. The
  in-app notification is in the transaction, so the user still finds the answer in the app.
- **Address.** `User.email`, as GitHub returned it at first sign-in. `emailVerified` is not
  checked: the GitHub sign-in never sets it, so checking would block every email. A null address,
  or one that is not a single plain address, is skipped. **It may be unverified:** when the GitHub
  profile has no public email, Auth.js takes the primary entry from GitHub's `/user/emails` and
  ignores its `verified` flag. So a user could make us email an address that is not theirs; the
  unsubscribe link in it works for whoever receives it. Accepting only verified addresses means
  replacing the provider's `userinfo.request` in `src/auth.ts`. That changes sign-in and cannot be
  tested here without real GitHub, so it was left for when that is possible.
- **Content.** Plain text only, so there is no HTML to escape. Control characters, line breaks
  and invisible characters are removed from the idea title and username, and both are cut. The
  actor is shown by GitHub username, not display name, because a display name can hold any text,
  including a link. The requester's message is left out for the same reason. Links use `AUTH_URL`,
  never the request's Host header.
- **The title is not trusted either.** It is free text, and the owner can change it while requests
  are pending and then close the idea, which would put any link in an email from our domain to
  every requester. Mail clients turn plain text into links. So when `looksLikeLink` finds
  `://`, `www.`, an address, an IPv4 address or a word ending like a domain (`word.tld`), the email
  says "your idea" or "an idea" and only the linked page shows the title. "Node.js", "v2.0.1" and
  "e.g." are shown. "Socket.io" and "ASP.NET" are not, because those are real domains. Breaking the
  link up instead was rejected: mail clients differ in what they still recognise.
- **One switch.** `User.emailNotifications` (default true, migration
  `20261223192416_email_notifications`) covers all three emails. Three switches would be more
  settings than three rare emails need.
- **Unsubscribe link.** `/unsubscribe?token=<user id>.<HMAC-SHA-256>`. The key is derived from
  `AUTH_SECRET` with HKDF for this purpose only, and signatures are compared with
  `timingSafeEqual`. The token does not expire, since an old email must still work, and it can
  only switch emails off. The GET page only reads, so a mail scanner that opens links changes
  nothing. Its button posts to `/api/unsubscribe`, the same route the `List-Unsubscribe` and
  `List-Unsubscribe-Post` headers name for one-click unsubscribe (RFC 8058). Repeating it is fine.

Rejected: a durable outbox table with a worker (survives crashes and allows retries, but needs a
scheduler, claiming, retry limits and clean-up, for an email that repeats what the app already
shows; it is the next step if lost emails become a real problem, and `withRequestEmails` is the
one place to change); sending inside the transaction (holds the Team lock during a network call,
and can email about something that is then rolled back); awaiting the send in the action (the user
waits for the provider); a random token stored per user (a column and a lookup, for nothing the
signature does not give); unsubscribing on GET (scanners would do it).

Known limits: a title can still mislead in words alone, without a link ("Your account is locked").
No real provider has sent a message, so delivery, spam placement and the one-click
headers are untested in a real mailbox. Changing `AUTH_SECRET` invalidates the links in emails
already sent. The stored address is not refreshed when it changes on GitHub. Wrong tokens
are limited per address, valid ones are not (D-030).

## D-034 Webhook: a URL and a derived secret per team

**What was wrong.** D-024 used one secret for all teams and handed it to every owner who connected
a repository. It then chose the team from the repository named in the payload, which the sender
writes. So any owner with the secret, or anyone it leaked to, could sign a payload naming another
team's repository and put false activity on that team's page: a person, a branch, a commit message
or pull request title and a github.com link. D-024 says "the repository match already stops a
holder of the app secret from writing into another team's list". That is wrong: repository links
are public on the team page, so the match stops nobody. This was possible from the
merge of F-16 (1a7f776, 23 December 2026) until this change. The app was not deployed in that time
and no real webhook was ever installed, so nobody was affected.

**Now.**
- **URL per team:** `POST /api/webhooks/github/<team id>`. The team comes from the URL, not from
  the payload.
- **Secret per team, never stored:** HKDF-SHA-256 of `GITHUB_WEBHOOK_SECRET` with the info string
  `shipweekend/webhook/team/v1:<team id>`, 32 bytes as hex (`src/lib/webhook-secret.ts`). The id
  comes after a fixed prefix and its format is checked, so two ids cannot give the same key. The
  keys for unsubscribe links (D-033) and rate-limit addresses (D-030) use other info strings and
  start from `AUTH_SECRET`; a test compares all three from the same input.
- **The app secret is key material only.** It is shown to nobody and accepted as a signature key
  nowhere.
- **Order of checks:** rate limit (429) → app secret configured (503) → team id has a possible
  format (401) → size (413) → signature with that team's secret (401) → event (204) → delivery id,
  JSON and Zod (400) → the team exists, is STARTED or SHIPPED, and the payload names its saved
  repository (else 202) → insert for that team (201, or 200 for a replay).
- **Unknown teams look like wrong signatures.** A key can be derived for any id, so the route checks
  the signature without asking whether the team exists. A malformed id gets the same 401. Apart from
  the rate-limit counter, nothing touches the database before the signature is verified.
- **The repository must still match.** It keeps activity from an old or mistaken webhook off the
  page after the link changes. It is no longer what separates teams.
- **The old address was removed** (404) instead of answering 410. No webhook was ever installed, so
  there is nobody to tell, and a route that does nothing would have to be kept and limited.
- **A shared repository** needs one webhook per team; GitHub allows several. One delivery writes to
  one team. The unique key stays `(deliveryId, teamId)`: the sender chooses the delivery id, so with
  `deliveryId` alone one team could use up an id and block another team's row.

**How the owner gets the secret.** The page shows the URL and a "Show webhook secret" button. The
button calls a server action that checks the session, validates the id, checks ownership in the
database and counts against a limit of 20 an hour per user (`webhook-secret`). The secret is only in
that answer (`no-store`) and in the open tab, not in the HTML of a page view. It is not logged, and
the logger hides the field `webhookSecret` by name.

Rejected: a random secret per team in the database (it allows rotation for one team, but needs a
migration, encryption at rest and a second key to manage, and it would be in every backup);
one app secret plus the team id in the URL (any owner could still sign for any team); showing the
secret in the page (it would be in every page view, in browser caches and in screenshots).

Known limits:
- **No rotation for one team.** The secret always follows from the app secret and the team id. If one
  leaks, the only remedy is to change `GITHUB_WEBHOOK_SECRET`, which changes the secret of **every**
  team at once: each owner must copy the new one into GitHub, and deliveries get 401 until then.
- **The app secret must be random** (`openssl rand -hex 32`). An owner knows one derived value and
  could test guesses against it offline. The 16-character minimum does not make a phrase safe. A value
  that was ever given to an owner under D-024 must be replaced, because it now yields every secret.
- **An owner can still forge activity on their own team's page**, because they know their own secret.
  Any webhook secret that the owner sets up has this limit. Repo activity is information, not proof.
- No real GitHub delivery has been received yet.

## D-035 Production start-up refuses missing sign-in settings

**What was wrong.** Without `AUTH_SECRET`, `AUTH_URL` or the GitHub credentials the app started, public
pages worked and `/health` said "ok", but nobody could sign in. Nothing told the deployer.

**What is checked** (`src/config/production-env.ts`, called by `register()` in `src/instrumentation.ts`):

| Variable | Rule |
|---|---|
| `DATABASE_URL` | parses as a `postgres:` or `postgresql:` URL; a URL without a host (socket) is accepted, as by the driver |
| `AUTH_SECRET` | at least 32 characters, and not the placeholder of `.env.example` |
| `AUTH_URL` | parses, has no path, and is `https:`; `http:` only for `localhost`, `127.0.0.1` and `[::1]` |
| `AUTH_GITHUB_ID`, `AUTH_GITHUB_SECRET` | not empty |

Auth.js accepts a secret of any length. 32 is our own minimum, below the 44 characters of
`openssl rand -base64 32`, which the docs tell people to run. The placeholder is long enough, but it is
public: with it anybody could make a session for any user.

`GITHUB_WEBHOOK_SECRET` stays optional. When it is set but too short, one warning says that webhooks are off.

**Only in the production build kind**, taken from the compiled value (D-032) and not from `NODE_ENV`.
Development works without GitHub credentials, and the e2e build has its own checks. `next build` does not
call `register()`, so a build still needs only `DATABASE_URL`.

**What happens on failure.** The same as for a wrong `TRUSTED_PROXY_HOPS` (D-030): `register()` throws one
error that lists every problem, by variable name and rule and never by value. Next.js prints it, stays up and
answers 500 to everything, `/health` and `/health/live` included, so a host that waits for a healthy answer
does not send traffic to it.

Rejected: `process.exit` (a second behaviour next to the existing check, and hosts already see the 500);
reporting it in `/health` only (the app would still take traffic on hosts that do not look at the body);
calling GitHub to test the credentials (a start-up that depends on another service).

Known limit: only the form is checked. A wrong client ID, client secret or address shows at the first sign-in.
