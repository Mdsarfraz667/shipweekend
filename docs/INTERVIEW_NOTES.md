# ShipWeekend — interview notes

For explaining the project out loud. Each feature: what was decided, what was rejected and
why, and questions an interviewer is likely to ask, with short honest answers. Everything
here was checked against the code on branch `feat/11c-seed-docs` (from `main` at
`140821f`). File paths are given so you can open the code while answering.

The one-sentence architecture, which most answers come back to:
**pages read through queries; forms post to thin server actions; actions take the user id
from the session and call a service; services validate with Zod, check permissions against
the database, write in a transaction and return a typed `Result`; PostgreSQL constraints
are the last line of defence.**

---

## 1. Setup, sign-in and layout

**Decisions**
- **Auth.js v5 with JWT sessions** and the Prisma adapter for `User`/`Account`
  (`src/auth.ts`). Rejected database sessions: Auth.js Credentials (the test sign-in) only
  works with JWT.
- **Two-layer access check.** `src/proxy.ts` (Next 16's renamed middleware) redirects
  requests without a session cookie away from protected paths. It only looks at the
  cookie's presence, so it is "optimistic". The real check is `requireUser()`
  (`src/server/auth/session.ts`), called in every protected page and every server action;
  it verifies the JWT and re-reads the user from the database.
- **Test sign-in** (username + chosen gate result) for development and Playwright, only
  when `ENABLE_TEST_LOGIN=true` and `NODE_ENV !== "production"` (`src/config/env.ts`).
- **Safe redirects.** Every `callbackUrl`/`next` goes through `safeCallbackUrl`
  (`src/lib/safe-redirect.ts`): only same-origin relative paths; `//evil`, backslashes and
  control characters fall back to `/`.
- **Whole schema in the first migration** (D-004) so features could be built in parallel
  without migration conflicts. CHECK constraints are hand-written in the migration SQL
  because Prisma cannot express them.
- **Design tokens** in `src/app/globals.css` (Tailwind 4 `@theme`), contrast measured
  (`docs/DESIGN.md`), focus ring 3px, touch targets ≥ 44px.

**Questions**
1. *Why is the test sign-in safe?* It cannot exist in a production build: the Credentials
   provider is only registered when `isTestLoginEnabled()` is true, `authorize` checks it
   again, the form is not rendered, and the function returns false whenever
   `NODE_ENV=production`, regardless of the flag. Unit tests cover the flag combinations.
   The honest weak spot: on a server started with `next dev` (NODE_ENV=development) and
   the flag on, anyone could sign in as **any** username, including a real user's, because
   the upsert matches on username. So "never expose `next dev` publicly with the flag on"
   is a deployment rule, not something the code can enforce.
2. *Why both a proxy check and `requireUser()`?* The proxy gives a fast redirect without a
   database query but only sees that a cookie exists. Server actions are public POST
   endpoints that the proxy does not protect at all, so every action calls
   `requireUser()` itself.
3. *What happens to a JWT of a deleted user?* `requireUser()` re-reads the user; no row
   means signed out. What JWTs cannot do is instant revocation of a live session; that is
   the cost of JWT sessions.
4. *How do you stop open redirects after sign-in?* `safeCallbackUrl` parses the value
   against a fake origin and only returns it if the origin did not change, plus explicit
   rejects for `//`, `\` and control characters. Unit-tested.

## 2. Profile and public profile

**Decisions**
- **The service input has no user id.** `updateProfile(actorId, input, deps)`; the action
  passes the session user, and Zod strips unknown keys, so the write is always
  `WHERE id = actorId` (`src/server/services/profile.ts`). Rejected: a `userId` field plus
  an equality check (one forgotten `if` away from editing anyone).
- **Skills from a fixed list** (`src/config/profile.ts`), lowercase ids, 1–15. Rejected
  free-text tags: useless for later matching.
- **`profileCompletedAt` set once** by a second `UPDATE … WHERE profileCompletedAt IS NULL`
  in the same batch, so two racing first saves still set it exactly once.
- **Public profile DTO with a fixed key set** (no email, id or gate numbers; `verified`
  boolean instead). The user id needed for shipped projects and reliability is looked up
  in a separate server-only helper and passed only to server components.
- **Onboarding detour** decided by an explicit `hasCallbackUrl` form field from the sign-in
  page (`src/app/signin/sign-in-target.ts`). It replaced an earlier `Referer` heuristic.

**Questions**
1. *How do you stop one user editing another's profile?* There is no id in the input to
   forge; tests smuggle `id`, `userId`, `username`, `gateStatus` and assert the other row
   is unchanged.
2. *Why validate in the service and not just the form?* The browser is not trusted and
   services are the one path every write takes; they are tested without HTTP.
3. *Why does `/u/Octo` work for `octo`?* GitHub logins are case-insensitive: exact match
   first (index), then case-insensitive fallback, then redirect to the stored spelling.
   The fallback cannot use the unique index; an index on `lower(username)` would fix that.
4. *Why does an unknown profile return HTTP 200?* The route streams from a root
   `loading.tsx`, so the status is sent before `notFound()` runs. The page adds `noindex`.
   Removing the loading boundary would give a real 404.

## 3. GitHub experience gate

**Decisions**
- **Rules**: account ≥ 365 UTC calendar days old, ≥ 20 merged PRs authored, ≥ 200
  contributions in the last 12 months (`src/config/gate.ts`). Pure `evaluateGate`.
- **Two GraphQL requests** with the user's own token (`src/server/github/live-client.ts`):
  `viewer { login createdAt contributionsCollection { … totalContributions } }`, then
  `search(query: "is:pr is:merged author:<login>", type: ISSUE) { issueCount }`. The second
  needs the login, so one request was not possible. The login is validated and passed as a
  GraphQL variable. 10-second timeout, Zod-validated responses.
- **Scopes `read:user user:email` only.** Rejected `repo` (full read/write to private code)
  even though it would let search count private merged PRs.
- **ERROR is its own state.** Timeout, non-2xx, GraphQL error, rate limit, missing token or
  malformed body → `gateStatus = ERROR`, previous numbers kept. ERROR blocks gated actions
  but is never shown as a failure. Rejected: keeping the old PASSED (an expired token would
  pass forever) and turning errors into FAILED (punishes users for GitHub outages).
- **24-hour cache** of PASSED/FAILED in `User` columns (`src/server/gate/check.ts`);
  re-check cooldown 60 s measured from `gateCheckedAt`. Pages never call GitHub; only
  sign-in (in `after()`), the re-check button and the guard do.
- **One guard**: `requireEligibleDeveloper(userId, deps)` (`src/server/gate/require.ts`),
  called by the `createIdea` and `requestToJoin` services.

**Questions**
1. *What happens when GitHub is down?* The check stores ERROR and the guard returns
   `GATE_ERROR`: posting and joining are refused with "try again; this does not count
   against you". Users with a fresh (< 24 h) PASSED are not affected because the cache is
   used without calling GitHub. Sign-in itself never waits for GitHub (the check runs in
   `after()` and swallows errors). The next gated action retries automatically.
2. *How is the 24 h cache tested?* Injected clock and a fake client that records calls:
   at 24 h − 1 s GitHub is not called, at 24 h it is called once.
3. *How do you keep the token from leaking?* Loaded only inside the live client, sent only
   in the Authorization header, never logged; failure reasons go through a redaction step
   (a test makes the fake GitHub echo the token and checks it becomes `[redacted]`).
4. *Can someone game the gate?* They could farm trivial merged PRs in their own repos.
   That is a limit of the rule, not of the code. Injection through the login is blocked by
   the login pattern and the GraphQL variable.
5. *What has not been verified?* Nothing ran against the real GitHub API: private
   contributions with `read:user`, private merged PRs (probably not counted), and the exact
   rate-limit response shapes all come from the docs (`docs/SETUP_FOR_HUMAN.md` §7).

## 4. Post, edit and close an idea

**Decisions**
- **Gate in the service**, after validation and before any write
  (`src/server/services/ideas.ts`). The `/ideas/new` page calls the guard too, only to
  explain instead of showing a form that cannot succeed.
- **Idea + role slots + team (FORMING, `memberCount` 1) + owner membership in one
  transaction.** Rejected lazy team creation: every later feature would need a
  "no team yet" branch.
- **Weekend from a list of the next 26 Saturdays (UTC)**, still validated on the server:
  Saturday, strictly after today, at most 183 days ahead.
- **Edit and close lock the Team row** (`SELECT id FROM "Team" WHERE "ideaId" = … FOR
  UPDATE` in `loadForOwnerChange`) before checking owner / OPEN / FORMING, so they are
  serialised with accept and start.
- Slots with a member or join requests cannot be removed (rename is allowed); reordering
  parks slots on negative positions first because `unique(ideaId, position)` is not
  deferrable.

**Questions**
1. *Why check the gate in the service when the page hides the form?* Anyone can POST to an
   action, and the gate result can change between page load and submit. An e2e test flips
   the user to FAILED after the form loads and proves the submit is refused.
2. *How do you stop the owner deleting a role someone holds?* The update loads slots with
   member and request counts under the lock and refuses with the role's name.
3. *What if the database fails halfway through creating an idea?* One transaction: all
   rows or none; the thrown error reaches the route's error boundary.
4. *Can a close and an accept interleave?* No: both take the Team row lock first, so one
   waits for the other and re-reads. (An older note claimed close did not lock; the code
   does.)

## 5. Browse, filter and paginate

**Decisions**
- **Filters in the URL** (`skill`, `role`, `from`, `to`, `page`) with a plain GET form
  (`next/form`). Rejected client state + fetch.
- **Parsing never throws** (`src/lib/ideas-filters.ts`): bad values are dropped, `page`
  falls back to 1, inverted ranges are swapped, LIKE wildcards in `role` are escaped.
- **Offset pagination with a total**, ordered `weekendDate, createdAt DESC, id`. Rejected
  cursors: cannot jump to a page, and the data set (upcoming open ideas) is small.
- Only OPEN ideas with `weekendDate >= today` are ever returned, whatever the URL says.

**Questions**
1. *Which index serves which filter?* `Idea(status, weekendDate)` for the base query and
   sort; GIN on `stack` for `skill` (`stack @> ARRAY[tag]`, tags stored lowercase so no
   `lower()` is needed). The role filter is a `%contains%` match and is **not**
   index-backed; it runs only on ideas that passed the indexed filters, at most 3 slots
   each. A `pg_trgm` index would fix it if it mattered. No `EXPLAIN` on large data was
   captured.
2. *What does `?page=abc&from=2026-02-30` do?* Page 1, date dropped, HTTP 200.
3. *Why offset and not cursor?* Numbered pages and a total are shown; bounded data.
   Switching later only touches `listOpenIdeas`.

## 6. Join requests and the 4-member limit

**Decisions**
- **`acceptRequest`** (`src/server/services/join-requests.ts`): a fast owner check without
  a lock, then one READ COMMITTED transaction: `set_config('lock_timeout', '5000ms', true)`,
  `SELECT … FROM "Team" WHERE id = $1 FOR UPDATE`, re-read the request (PENDING), owner,
  idea OPEN, team FORMING, slot belongs to the idea and is empty, and
  `max(memberCount, COUNT(*) of members) < 4`; then insert the member, increment
  `memberCount`, mark ACCEPTED with `WHERE status = 'PENDING'` (0 rows → roll back), and
  decline the other pending requests for that slot (or all of them when the team is now
  full). Decline takes the same lock. `startTeam` and idea edit/close lock the same row.
- **Constraints as backstop**: `unique(roleSlotId)`, `unique(teamId, userId)`,
  `unique(ideaId, userId)` on requests, `CHECK (memberCount BETWEEN 1 AND 4)`. Violations,
  lock timeouts, deadlocks and serialization failures are translated from the SQLSTATE
  (read from the pg adapter's error metadata) into `CONFLICT` / `RULE_VIOLATION`; anything
  else is re-thrown.
- Rejected: SERIALIZABLE + retry (losers need retry loops), advisory locks (on a made-up
  number; other code must remember to take them), optimistic
  `UPDATE … WHERE memberCount < 4` (protects the count but not the slot or PENDING check),
  constraints alone (raw errors as control flow; rules like "owner only" cannot be
  constraints).
- No re-request after a decline (one row per idea and user, kept as history).

**Questions**
1. *How do you know the team limit holds under concurrency?* Three layers. (a) Design:
   every change to a team's membership or status takes the same row lock, and all checks
   are re-done under it in READ COMMITTED, so each transaction sees what the previous one
   committed. (b) The database: `unique(roleSlotId)` and the CHECK make a fifth member or a
   double-filled slot impossible to store, even for code that skips the lock. (c) Evidence:
   `tests/integration/join-race.test.ts` fires 12 accepts for 3 slots at once (and 10
   accepts for one last slot) on real PostgreSQL, 20 iterations each, asserting exactly
   one winner per slot, `memberCount` equal to real rows and ≤ 4, and every loser getting a
   typed result. On gated iterations it holds the lock from another connection and polls
   `pg_stat_activity` until it sees backends waiting on the lock (it saw 10, the pool
   size), so the accepts really overlap. `scripts/race-loop.sh` runs the file 20 times;
   the last recorded run passed 20/20 (`docs/PROGRESS.md`, 2026-12-23 00:20).
2. *Why lock the Team row and not the RoleSlot?* The invariant is per team. Per-slot locks
   would let accepts for different slots both see "3 members".
3. *Why keep constraints if you lock?* A future code path, script or manual SQL might not
   take the lock.
4. *Why is READ COMMITTED enough?* After `FOR UPDATE` returns, each statement takes a new
   snapshot, and all writers are serialised on the same row. SERIALIZABLE would add retries
   without adding safety here.
5. *What does the losing user see?* "That role was just filled." (or "please try again"
   after a 5-second lock wait), nothing written, page revalidated.

## 7. Team page

**Decisions**
- **Role from the database on every write** (`requireRole`, `isTeamMember` in
  `src/server/services/teams.ts`), never from page flags or hidden fields.
- **Tasks looked up with their team** (`where: { id: taskId, teamId }`), so another team's
  task id gives `NOT_FOUND`; assignees must be members of the same team.
- **`startTeam`**: owner check outside the lock (strangers never queue), then the Team row
  lock, re-read status and goal, and a conditional `updateMany(… status: FORMING, goal not
  null)` kept as a backstop. Lock timeout → `CONFLICT` "try again".
- Links must be `https://` with a real host and no credentials; checked again before
  rendering an `href`.
- The checkbox sends the desired `done` value, so a double submit is harmless.

**Questions**
1. *The page hides forms from non-members. Isn't that enough?* No; actions are public
   endpoints. Tests run every write as an outsider and as a member of another team and
   assert nothing changed.
2. *What if the owner double-clicks Start?* The second transaction waits for the lock,
   sees STARTED and returns "already started". A test runs two starts at once and 20
   concurrent start+accept iterations.
3. *How do you stop `javascript:` links?* Validation requires `https:` and a host; render
   re-checks; React escapes text; links get `rel="noopener noreferrer"`.

## 8. Demo submission

**Decisions**
- **Upsert on `teamId` under the Team row lock** (`src/server/services/demos.ts`): two
  members submitting at once queue; the first creates, the second edits.
- **Shared pure deadline rule** `demoEditability` used by the service and the UI: members
  of a STARTED/SHIPPED team, until Monday 00:00 UTC after the weekend (`now >= end` is
  closed).
- **First submit sets SHIPPED + `shippedAt` in the same transaction**; later edits do not
  move it, and `submittedById` is kept.
- `isAllowedDemoUrl`: https only, host, no credentials, ≤ 300 chars, re-checked at render.

**Questions**
1. *Two teammates submit in the same second?* Lock → one creates, one updates; one demo
   row (tested; `unique(teamId)` is the backstop).
2. *How do you test the deadline?* Injected clock: 1 ms before Monday 00:00 UTC allowed,
   exactly 00:00 refused.
3. *Why not `z.url()`?* It accepts `javascript:`, `data:` and `http:`.

## 9. Gallery and shipped projects

**Decisions**
- **Plain `<img>`** for screenshots (browser loads it lazily, fixed 16:9 frame,
  `no-referrer`, placeholder on error). Rejected `next/image` with a wildcard host: our
  server would fetch any URL a user types.
- **Only SHIPPED teams**, filtered in the query (gallery and detail).
- **Explicit `select` shapes** with public fields only; tests serialise results and assert
  no email.
- Offset pagination, `createdAt DESC, id DESC`, `?page=` parsed strictly and capped.

**Questions**
1. *Why not `next/image`?* Unknown hosts → open image proxy / SSRF risk, or a wildcard
   allow-list.
2. *How would it scale to 100k demos?* Cursor pagination on `(createdAt, id)`, cached
   count, maybe denormalise "shipped" onto `Demo` for a matching index.
3. *How do you know no email leaks into the page?* Explicit selects plus a test that the
   serialised data has no email; an e2e test also checks the raw HTML of a profile for ids,
   emails and gate numbers.

## 10. Participation and reliability

**Decisions**
- **Confirmation rules** (`src/server/services/participation.ts`): actor and subject are
  members (read from the database), not yourself, team STARTED/SHIPPED, weekend ended,
  once per (team, confirmer, subject). Backstops: unique index and
  `CHECK (confirmerId <> subjectId)`; a racing duplicate becomes `CONFLICT`.
- **Formula** (`src/lib/reliability.ts`, constants in `src/config/reliability.ts`): a team
  counts only if it started, its weekend ended, and ≥ 2 **distinct** teammates answered
  about the user; a teammate's answer in their k-th counted team with this user weighs
  1/k; `score = round(100 × (1 + Σ w·tookPart) / (2 + Σ w))`; otherwise "Not enough data
  yet". Pure function; the query only loads rows.
- Rejected: plain average, Elo/PageRank, owner-only rating, self-report, a mutual-vote
  discount (punishes the honest case).

**Questions**
1. *How can two friends game the reliability score, and what stops them?* Alone, they
   cannot: a 2-person team never has 2 distinct voters, so it never counts. In a bigger
   team, one friend's "yes" is one answer among several, and an honest "no" weighs the
   same (friend yes + honest no + the neutral prior = 50). Teaming up with the same friend
   again adds 1/2, then 1/3 of a vote. One perfect weekend gives 75–80, not 100. What does
   **not** stop them: three colluding people on one team can vouch for each other (each has
   two distinct voters); one person with several gate-passing GitHub accounts can fill a
   team; and colluders can also vote an honest teammate down. Stopping that needs outside
   evidence such as commits to the team repo during the weekend (the repo URL is already
   stored).
2. *Isn't it unfair that 2-person teams never count?* Yes, it costs honest pairs. The
   alternative is that any pair can mint a score.
3. *Two concurrent submissions of the same answer?* The unique index lets one insert win;
   the other P2002 becomes `CONFLICT` (tested with `Promise.all`).
4. *Why a pure function?* Hand-calculated worked examples become unit tests (e.g. the
   repeat-friend example gives 41 where a plain average gives 50); it is deterministic
   because it sorts its input.
5. *Can someone vote before the weekend is over?* No; the server clock decides
   (`deps.now() >= weekendEnd`), not the browser.

## 11. Seed, docs, accessibility and the full-flow test

**Decisions**
- **Seed** (`prisma/seed.ts`, `prisma/seed/*`): 11 `seed-` users (8 pass, 2 fail with
  stored numbers, 1 unchecked) and seven ideas covering every stage, including a full
  started team and a shipped demo, with dates computed from "now". Idempotent by deleting
  every `seed-` user (cascade) and recreating rows with fixed ids in one transaction. It
  refuses `NODE_ENV=production` and any database whose actual name
  (`SELECT current_database()`) does not contain dev/development/local/test. It builds its
  own Prisma client because `src/server/db.ts` imports `server-only`, which only resolves
  inside Next.js. Rejected: upserting every row (much more code for the same result) and
  checking the URL in `DATABASE_URL` instead of asking the server.
- **Integration test** runs the real seed twice against the test database and checks
  stable counts and ids, every stage, `memberCount` = real rows, no shared slots, expected
  reliability scores (86 and 25), and that the production guard throws before any write.
- **Accessibility**: axe checks on the main pages (no serious/critical violations), 375 px
  no-horizontal-scroll checks, skip link, keyboard-only form tests, heading order on the
  team page (`tests/e2e/a11y.spec.ts`, `integration-*.spec.ts`).
- **Full-flow Playwright test** (sign in, post, request, accept, start, submit demo, see it
  in the gallery, at phone and desktop widths): being built by another agent on a separate
  branch at the time of writing; not on this branch.

**Questions**
1. *Why can the seed not wipe production?* Two independent guards: NODE_ENV and the
   database's own name. Both are tested. It also only deletes `seed-` users and their
   ideas; real rows survive (tested with a real user).
2. *Why fixed ids?* Re-running keeps the same ids, so links and signed-in test sessions
   stay valid across re-seeds.
3. *How do you sign in as a seeded user?* The test sign-in upserts by username, so typing
   `seed-eve` signs in as the seeded row. It also rewrites the gate columns to the option
   you pick, so pick the matching one.

---

## What I would do next

1. Do the real GitHub sign-in (B-001) and push to GitHub so CI runs once.
2. Rate limiting on server actions (per user and per IP), at least for join requests and
   posting.
3. Objective participation evidence: count each member's commits to the team repo during
   the weekend (needs the webhook feature) and weight confirmations by it.
4. `pg_trgm` index for the role filter and `lower(username)` index for profile lookups,
   with `EXPLAIN` on realistic data.
5. Real 404 status codes for unknown teams, demos and profiles (move the loading
   boundaries).
6. Notifications for join requests and a weekend countdown (owner's backlog).
7. Make `closeIdea` use the same `lockTeam` helper and transaction settings as accept and
   start (it locks the same row, but without the 5-second `lock_timeout`).

## What is not verified

- Anything against the real GitHub OAuth app or GraphQL API (sign-in, token storage, live
  numbers, private contributions, rate-limit shapes).
- CI on GitHub Actions (never pushed).
- The full-flow Playwright test and the join form on the idea page are not on this branch.
- Performance with large data (no `EXPLAIN` on big tables, no load test).
- Behaviour behind a reverse proxy or on a real host (`AUTH_TRUST_HOST`, HTTPS cookies).
- `tests/integration/teams-start-lock.test.ts` is known to be flaky (reads
  `pg_stat_activity` too early); a fix is on another branch.
