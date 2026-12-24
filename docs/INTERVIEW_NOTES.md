# ShipWeekend — interview notes

For explaining the project out loud. Each feature: what was decided, what was rejected and
why, and questions an interviewer is likely to ask, with short honest answers. Everything
here was checked against the code on branch `feat/11c-seed-docs` (from `main` at
`140821f`). Section 11 and "What is not verified" were re-checked on `feat/11d-a11y`
(from `main` at `b54fdb3`). File paths are given so you can open the code while answering.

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
  when `ENABLE_TEST_LOGIN=true` and the code was compiled as a development or e2e build
  (`src/config/env.ts`, `src/config/e2e-build.ts`, D-032).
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
   again, the form is not rendered, and the function returns false in every normal build
   because the kind of build is compiled in. `pnpm check:prod-guards` attacks such a build.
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
4. *How does an unknown profile return a real 404 when the page streams?* A `loading.tsx`
   fixes the status at 200 as soon as it is sent. A layout above it looks the username up
   first and calls `notFound()`; the skeleton streams only for profiles that exist (D-027).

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
- **Full-flow Playwright test** (`tests/e2e/full-flow.spec.ts`), run on both projects
  (desktop 1280×800, phone 390×844), two tests in serial mode sharing one team:
  1. Entirely through the UI, one browser context per person: the owner signs in from the
     header link, completes onboarding, posts an idea with two roles; Alice finds it on
     `/ideas` with the skill filter and requests Frontend; a third user opens the join form
     while passing the gate, is flipped to FAILED by a fresh sign-in in another context, and
     the submit is refused by the server ("does not meet the experience requirements") —
     the test then reads the database to prove no request row exists, and after a reload
     the page offers no form; Bob finds the idea with the open-role filter and requests
     Backend; the owner accepts both (roles filled, "3 of 4 members", the refused user now
     sees "This team is full."); on the team page Start is disabled until the goal is saved,
     then the team starts; Alice adds a task and posts an update; Bob submits the demo; a
     signed-out visitor pages through the gallery to the demo card, opens the detail page,
     and sees the project with Alice's role on her profile ("Not enough data yet").
  2. **The one database write**: confirming participation only opens after the weekend
     ends (`deps.now() >= weekendEnd`, server clock), and test 1 could only post an idea
     for an upcoming weekend (which is also what let it submit the demo). A test cannot wait
     for a real weekend, so it moves the idea's `weekendDate` to a past Saturday with one
     parameterised `UPDATE "Idea"`. Everything after that is UI again: the owner and Bob
     each confirm Alice took part (neither gets a control for themself), and a signed-out
     visitor sees 75% on Alice's reliability card (two distinct teammates on one team:
     `round(100 × (1 + 2) / (2 + 2))`).
  Every step waits on what a user would see; there are no fixed sleeps.
- **Accessibility pass** (`docs/notes/11d-a11y.md`, `tests/e2e/a11y-routes.spec.ts`):
  every route in its main states (signed out; owner, member, requester, non-member,
  gate-failing and brand-new user; validation errors; not-found) is checked by axe with
  the WCAG 2.0/2.1 A + AA tags plus 2.2 AA (target size), failing on a violation of **any**
  impact, at 1280 and 768 px (desktop project) and 390, 375 and 320 px (phone project),
  with no horizontal scroll, exactly one h1, no skipped heading level, the landmarks and
  the page title. A keyboard-only test signs in, posts an idea and sends a join request,
  checking a visible focus indicator at every Tab stop.
  What it found: axe itself found nothing on the existing pages (the tokens were already
  measured for contrast). The real problems were structural and behavioural: not-found,
  error and "can no longer be edited" pages had no h1; the join request's success was
  never announced (the revalidated page swaps the form for the status in the same
  render), now the status takes focus and says "Request sent"; failed submits left focus
  on the button, now the first invalid field gets focus; "Add a role" left focus behind the
  new row; after a client navigation that removed the focused link, the next Tab started
  past the end of the new page (focus now moves to `<main>`); small buttons were 36 px on
  phones (now 44); demo fields marked with `*` were not programmatically required; two
  success messages were inserted with their live region (unreliable), now the region is
  always present; the reduced-motion rule made the skeleton pulse flicker; no
  `global-error.tsx` for errors in the root layout.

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

## 12. Explainable teammate matching (F-12)

**Decisions**
- **Sentences, not a score.** `src/lib/matching.ts` returns a label ("Strong fit", "Good
  fit", "Partial fit") plus structured reasons, each with its sentence: stack technologies
  known and missing, skills typical for the role name, experience level next to the
  owner's, and hours of shared daytime with the owner. The UI shows every reason as a
  `<ul>`; the label is a text badge, never colour alone.
- **Fixed rules in one place.** Thresholds (09:00–22:00 daytime, 6 and 3 hours, half of
  the stack) and the role keyword → skill group table live in `src/config/matching.ts`.
  Strong = (half the stack or a role skill) and 6+ hours; Good = any matching skill and 3+
  hours; otherwise Partial.
- **Pure function, thin queries.** The matcher takes plain inputs (no database, no clock:
  the idea's Saturday is the date). `src/server/queries/matching.ts` loads only public
  profile fields and decides who gets what: nothing for signed-out visitors (no query at
  all), a "complete your profile" line without `profileCompletedAt`, no fit for your own
  idea or a team you are on, requester fit only for the idea's owner and only for pending
  requests. Fit results carry no user ids, emails or gate numbers (asserted on
  `JSON.stringify` in the integration test).
- **Time zones with `Intl` only.** Each person's 09:00 and 22:00 on that Saturday are
  turned into UTC instants via the zone's offset from `Intl.DateTimeFormat` (two passes so
  a daylight-saving change settles), then the windows are intersected. Half-hour zones
  give 8.5 hours; an invalid or missing zone is "unknown" and counts as 0, never throws.
- **Normalisation both ways.** Stack tags are free text, skills are fixed ids with labels,
  so both go through lowercase-letters-and-digits (`#` → "sharp", `+` → "plus") and are
  looked up by id, label and a short alias list ("golang", "k8s", "postgresql").
- **Nothing is ranked or filtered.** The browse order and pagination are unchanged; the
  card shows only the best open role (ties: first in slot order).

**Rejected**
- *Weighted numeric score* (e.g. 0.5·skills + 0.3·time zone + 0.2·level = 73%): looks
  precise, explains nothing, and every weight is an argument. A label from three
  documented rules plus the reasons is honest about how rough it is.
- *Ranking the browse list by fit:* breaks "soonest weekend first", makes pagination depend
  on the viewer (no shared ordering, harder to cache and test) and hides ideas that a
  person might still want. Filters already exist for narrowing.
- *Embeddings or an LLM:* unexplainable, non-deterministic, slow and costly per page view,
  and sends profile data to a third party. The inputs here are a fixed skill list and
  short tags, so exact rules are enough.

**Questions**
1. *Why is the label not a score?* Because the reasons are the product; the label only
   summarises fixed rules so the card can be scanned. Any number would imply precision we
   do not have.
2. *How do you know daylight saving is right?* The unit tests use 2026-03-14, when Los
   Angeles is already on UTC−7 and Berlin is still on UTC+1 (5 hours instead of 4), plus
   Kolkata (+5:30), zones with no overlap (Tokyo/Los Angeles) and an invalid zone.
3. *Can matching leak private data?* The queries select only skills, level and time zone,
   which are on the public profile already. The integration test serialises every result
   and checks for emails, gate fields and user ids.
4. *Does a Partial fit stop someone from requesting?* No. Matching is display only; the
   join and accept rules in the services are untouched.
5. *What happens to a role name the table does not know ("Hacker")?* It adds no role
   reason; the stack, level and time-zone reasons still show.
6. *What would you change with more time?* Let owners tag a role with skills explicitly
   instead of guessing from its name, and include Sunday for people who are available on
   Sunday only.

## 13. In-app notifications (F-13)

**Decisions**
- **One table, one migration.** `Notification` (userId, type enum, ideaId?, teamId?,
  actorId?, createdAt, readAt?) with index (userId, readAt, createdAt), migration
  `20261222215835_notifications`. Recipient, idea and team cascade; the actor is `SET NULL`.
- **Written in the event's transaction.** Each service calls `notify(tx, rows)`
  (`src/server/services/notifications.ts`) with its own transaction client after its writes:
  `requestToJoin` (owner), `acceptRequest` (requester, plus every auto-declined competitor),
  `declineRequest`, `closeIdea` and `startTeam` (every declined requester), `startTeam`
  (members except the owner), first `submitDemo` (members except the submitter). `notify`
  drops a row whose recipient is the actor. The three auto-decline paths share
  `declinePendingRequests` in `src/server/services/join-requests.ts`, which declines exactly
  the ids it read, under the Team lock, and notifies them.
- **Rendered at read time.** `src/server/queries/notifications.ts` turns type + idea title +
  actor name into a sentence ("Ada accepted your request to join “Snack tracker”. You are on
  the team."). A deleted actor reads "Someone …". Only public fields are selected.
- **Session-scoped reads and writes.** Count, list and mark-read take the user id from the
  session. Mark-read is `updateMany({ id, userId: actorId, readAt: null })`; another user's
  id returns NOT_FOUND and changes nothing. Mark all is the same without `id`.
- **UI.** Header bell (server-rendered count, sr-only "Notifications, 3 unread", badge "9+"
  above 9, 44 px target, not shown when signed out). `/notifications`: h1, `<ul>` with an
  "Unread" text badge plus a left accent border, `formatTimestamp`, per-row "Mark as read"
  and "Mark all as read" as `useActionState` forms (work before hydration), pagination of
  20, an empty state, `loading.tsx`, `error.tsx`. After "Mark as read" focus moves to the
  row's link (the button is gone); after "Mark all" to the h1, with a status message.
  Protected like `/settings/profile`: `src/proxy.ts` plus `requireUser()` with callbackUrl.

**Rejected**
- *Writing after commit / an outbox table with a worker:* after-commit loses the row if
  the process dies between the two writes; an outbox needs a worker, retries and
  idempotency for what is one INSERT that can simply join the transaction. An outbox earns
  its keep when delivery leaves the database (email, push), which F-13 does not do.
- *Storing the rendered text:* goes stale when an idea or user is renamed and copies
  user-written text into another table.
- *Polling or websockets for a live count:* the spec says page load only; polling costs a
  query per open tab every few seconds; websockets need a long-lived server process that a
  serverless deployment does not give.
- *Email:* a new secret, an outside service, bounce handling and unsubscribe rules.
- *Returning FORBIDDEN for another user's notification:* tells the caller the id exists.

**Questions**
1. *How do you guarantee a notification exists exactly when the event happened?* It is an
   INSERT in the same transaction: both commit or neither. Refused actions return before
   any write. The integration tests assert the count is unchanged for a non-owner accept,
   a request to a closed idea, a start without a goal, a non-member's demo and invalid
   input.
2. *Does it change the race behaviour of accept?* No. The INSERT happens under the Team
   lock that already serialises accepts. The race test now also checks that N accepts
   produce exactly one "accepted" row per member added and one "declined" row per declined
   request (20 iterations × 20 runs of `scripts/race-loop.sh`).
3. *Why can't a user mark someone else's notification?* The id comes from the form, but
   the user id comes from the session and is part of the `WHERE`. Zero rows updated plus "not
   yours" gives NOT_FOUND, identical to a missing id.
4. *What does the reader see if the actor deleted their account?* "Someone asked to join
   “…”." (`actorId` is set to NULL by the foreign key). If the idea is deleted the
   notification goes with it (cascade).
5. *How would you add email later?* Then an outbox makes sense: the transaction writes the
   notification, a worker sends mail for new rows and records delivery. The in-app row stays
   the source of truth.
6. *Why does the bell not update while I sit on a page?* By design for this version: the
   count is read on every page load and after mark-read (the actions revalidate from the
   root layout). Live updates are a later feature.
7. *What about the index?* `(userId, readAt, createdAt)` serves the unread count
   (`userId = ? AND readAt IS NULL`) and the list (`userId = ?` ordered by `createdAt`) for
   one user. No index on `actorId`/`ideaId`/`teamId`: cascades scan, acceptable at this size.

## What I would do next

1. Do the real GitHub sign-in (B-001) and push to GitHub so CI runs once.
2. Rate limiting on server actions (per user and per IP), at least for join requests and
   posting.
3. Objective participation evidence: count each member's commits to the team repo during
   the weekend (needs the webhook feature) and weight confirmations by it.
4. `pg_trgm` index for the role filter and `lower(username)` index for profile lookups,
   with `EXPLAIN` on realistic data.
5. Real 404 status codes for unknown ids: done (D-027).
6. A weekend countdown (owner's backlog). In-app notifications are done (§13); email or
   live updates for them are not.

## What is not verified

- Anything against the real GitHub OAuth app or GraphQL API (sign-in, token storage, live
  numbers, private contributions, rate-limit shapes).
- CI on GitHub Actions (never pushed).
- Real assistive technology: no VoiceOver, NVDA or TalkBack session was run. Focus moves
  and live regions are checked in Chromium through Playwright (focus, roles, names), not by
  listening to a screen reader. Windows high-contrast mode and 200% zoom were not checked
  by hand (320 px width is the automated proxy for reflow).
- The error boundaries (`error.tsx`, `global-error.tsx`) are reviewed but not exercised by
  a test: the app has no hook to make a query fail on demand.
- Performance with large data (no `EXPLAIN` on big tables, no load test).
- Behaviour behind a reverse proxy or on a real host (`AUTH_TRUST_HOST`, HTTPS cookies).
- `tests/integration/teams-start-lock.test.ts` used to be flaky (it read
  `pg_stat_activity` too early). Fixed on `main` (`b1a1a39`: it now waits until it sees a
  backend waiting on the `FOR UPDATE` lock); only a handful of runs have been observed
  since, not a long soak.

## 14. Owner dashboard (F-14)

**Decisions**
- **One server-rendered page over existing data.** `/dashboard` is a server component that
  calls `getDashboard(session user id, deps)`. No schema change, no new write path.
- **Every query filtered by the session user id.** The id never comes from the URL or the
  client, so there is nothing to tamper with; only public fields of other users are
  selected. An integration test serialises the result and checks it has no email, gate
  field or chat link.
- **Same words as the other pages.** Idea state comes from `ideaAvailability`, team stage
  from `teamDisplayStatus`, so "Open", "Team full", "Building", "Weekend over" match the
  idea and team pages by construction.
- **Next step is a pure function.** `nextStep(team, deps)` in `src/lib/next-step.ts` maps
  (status, goal set, demo in, owner or member, unanswered confirmations, `deps.now()`) to
  one sentence and an optional link to the right heading on the team page. Unit tests
  cover every case and 1 ms either side of Monday 00:00 UTC.
- **No N+1.** Filtered `_count` (pending requests, open slots, the viewer's own
  confirmations), one `groupBy` for tasks done, and one batched fit query for all pending
  requests. The query count is fixed whatever the list sizes.
- **Caps, not pagination.** Newest 50 ideas and teams, oldest 100 pending requests (a
  queue), newest 50 own requests, with "and N more". Constants in `src/config/dashboard.ts`.
- **Accept and Decline reuse the existing server actions.** The buttons were extracted
  into `RequestDecision` and used on both pages; the actions also revalidate `/dashboard`.
  After a decision the item leaves the list and focus moves to a status line that says
  what happened, so keyboard and screen-reader users are not dropped.

**Alternatives rejected**
- *A separate dashboard API (route handler) fetched from the client.* Another endpoint to
  secure, a loading spinner and a request waterfall for data the server can render
  directly, and JSON that could leak more fields than the page needs.
- *Client-side fetching with a cache library.* Nothing on the page updates live; server
  actions plus `revalidatePath` already refresh it after a decision.
- *Duplicating accept/decline in a dashboard action.* The team row lock, the 4-member
  check and the slot rules would live in two places and drift.
- *Calling `getRequesterFits` once per idea.* One query per idea; the batched
  `getPendingRequesterFits` does the same in one.

**Likely interview questions**
1. *How do you stop someone seeing another owner's requests?* The page passes the session
   user id; the query filters `idea.ownerId = viewer`. There is no id in the URL. The
   accept/decline actions re-check ownership in the service anyway.
2. *Why is the next step not stored?* It depends on the clock (Monday 00:00 UTC) and on
   other rows; deriving it is cheaper than keeping it in sync and is easy to unit test.
3. *What happens if two owners' tabs accept at once?* Exactly what happens on the idea
   page: the same action and service, the same `FOR UPDATE` lock and CHECK constraint.
4. *What if a user has 500 ideas?* They see the newest 50 and "and 450 more"; the counts
   are exact. Pagination is the next step if that ever happens.
5. *How is it tested?* Unit (next step, boundary), integration on real PostgreSQL (only the
   viewer's rows, decided requests excluded, counts, caps, empty user, no private fields)
   and Playwright on desktop and phone (accept and decline from the dashboard, member's
   next step, empty states, signed-out redirect, header link, axe, 320 px).

## 15. Idea search and weekend countdown (F-15)

**What.** A Search field on `/ideas` (`q` in the URL) that matches every word against the
title, the problem or a stack tag, and a plain-words countdown ("Starts in 3 days",
"Weekend in progress: 1 day 5 hours left", "Ended 2 days ago") on idea cards, the idea
page and the team page, plus "Demo due in …" for a started team without a demo.

**Decisions.**

- Search lives inside `browseWhere`, so the list, the count and the pages use one `where`
  and cannot disagree; the D-017 rule (only ideas that can still take a teammate) applies
  to search results for free.
- Per word: `ILIKE '%word%'` on title and problem with `%`, `_` and `\` escaped
  (`escapeLike`), OR the lower-cased word equal to a stack tag (`stack @> ARRAY[…]`,
  served by GIN(stack)). Words are ANDed. Tags are lower-cased on write, the same
  invariant the `skill` filter relies on.
- `q` is parsed with Zod with the other filters and never throws: trimmed, whitespace
  collapsed, cut to 80 characters, first 5 words kept. A long paste is cut, not rejected,
  so the user still gets results.
- The countdown is a pure function `weekendCountdown(weekendDate, now)` called with
  `deps.now()` on the server; unit-tested at every boundary (1 ms before and exactly at
  Saturday 00:00 and Monday 00:00 UTC). The team page computes it in the same query as
  `weekendOver`, so "Weekend over" and "Ended today" come from one instant.
- Plain text next to the date, not a live region: it does not change while you read it.

**Alternatives rejected.**

- *Full-text `tsvector` + GIN now*: ranking and stemming are better, but it needs a
  migration (a generated column and index), a language choice ("english" stems "invoices"
  to "invoic" but mangles tech names like "next.js"), and two other branches were landing
  at the same time with "no schema change" as the rule. It is the next step if the table
  grows past what a sequential scan handles.
- *Trigram index (`pg_trgm`)*: makes `ILIKE '%x%'` indexable, but also a migration and an
  extension; the data set (upcoming open ideas) is small.
- *Client-side ticking countdown*: it would need a client component, a hydration-safe
  first render, and could tick past Monday 00:00 while the server still renders the forms
  (or the reverse), contradicting the badge. A sentence correct at page load is enough for
  a 48-hour event.
- *Search-as-you-type*: a request per keystroke (or debouncing logic), results changing
  under a screen reader user while they type, and it would not work without JavaScript.
  The GET form is shareable and works everywhere.

**Likely questions.**

1. *Why not just `contains` on the stack array?* Prisma has no case-insensitive or
   substring filter for `text[]`. `has` with the lower-cased word is exact and indexed;
   tags are stored lower-cased, so it is case-insensitive in practice. Substring on tags
   would need raw SQL (`EXISTS (SELECT 1 FROM unnest(stack) t WHERE t ILIKE …)`).
2. *Is `q` safe against SQL injection?* Yes: Prisma sends it as a bound parameter; the only
   special meaning left is LIKE's `%`/`_`/`\`, which `escapeLike` neutralises (tested:
   `%` finds only "100%", `p_ain` does not match "Plain").
3. *Is the user's text safe in the page?* It is rendered as React text (“…”), never as
   HTML; a Playwright test searches for `<b>…</b>` and checks no `<b>` appears.
4. *Why does Friday 23:30 say "Starts in less than an hour" and not "Starts tomorrow"?*
   Because it is true and more useful; "Starts tomorrow" covers 1–24 hours before
   Saturday 00:00 UTC.
5. *What does someone in California see?* UTC, like every date in the app; the weekend's
   boundaries are UTC everywhere in the rules (D-018), so the countdown matches what the
   server will accept.
6. *How would you scale search?* Add a generated `tsvector` column over title, problem and
   stack with a GIN index, rank with `ts_rank`, and keep the same `q` parsing and URL.

## 16. GitHub webhook: repo activity on the team page (F-16)

**Decisions**
- **A route handler, not a server action.** GitHub posts JSON with its own headers, so
  `src/app/api/webhooks/github/[teamId]/route.ts` (`POST` only, Node.js runtime, dynamic) is the
  natural fit. It has no session, cookies or CSRF token: the HMAC signature *is* the
  authentication. The proxy's matcher already skips `/api`.
- **Verify before parsing.** The body is read once as raw bytes (capped at 1 MB, also for
  chunked bodies), the HMAC SHA-256 is compared with `timingSafeEqual`, and only then is
  the event header checked and the JSON parsed with Zod.
- **Thin route, pure core.** `src/lib/github-webhook.ts` holds signature check, URL
  normalisation, schemas and payload → event mapping (all unit-tested without a database);
  `recordRepoEvent` in `src/server/services/repo-events.ts` matches teams and inserts.
- **A URL and a secret per team (D-034).** The team id is in the URL, and the secret is derived
  from the app secret and that id with HKDF, so nothing is stored. The team must also be STARTED
  or SHIPPED and the normalised `repository.html_url` must equal its `repoUrl`. Two teams with
  one repository each add their own webhook.
- **The first version had a hole.** One secret for all teams, and the team chosen from the payload:
  any owner could sign activity for any other team. The repository name proves nothing, because
  the sender writes it. Found in review before anything was deployed.
- **Replays by constraint.** `INSERT … ON CONFLICT DO NOTHING` on `(deliveryId, teamId)`:
  a replay answers 200 and writes nothing, and five concurrent copies leave one row.
- **Store little, render as text.** Login, branch, count, first commit line, PR number and
  title, a github.com link. The sentence is built at read time and rendered by React.

**Alternatives rejected**
- *A stored random secret per team.* It would allow rotation for one team, but needs a
  migration and encryption at rest. Deriving it needs neither; the price is that rotation
  changes every team's secret at once.
- *A GitHub App with an installation flow.* Private key, installation tokens, permission
  screens: a large surface for a read-only list, and the brief forbids user tokens here.
- *Polling the GitHub API.* Needs a token per team, burns rate limits, is late, and runs a
  background job the app does not otherwise have.
- *Trusting the repository name without a signature.* Anyone who can reach the URL could
  post "merged 40 PRs" for any team: the activity would prove nothing.

**Likely interview questions**
1. *Why do you need the raw body?* The signature is an HMAC over the exact bytes GitHub
   sent. Parsing and re-serialising changes whitespace, key order or escapes, so the HMAC
   would not match (there is a test that signs a re-serialised body and gets 401). Reading
   the body once as bytes also avoids parsing attacker input before it is authenticated.
2. *Why `timingSafeEqual` and why check the length first?* A normal string compare stops
   at the first different byte, so response time leaks how much of a guess is right.
   `timingSafeEqual` throws on different lengths, so the header is validated as exactly
   `sha256=` + 64 hex digits and both sides are 32-byte buffers.
3. *How do you stop replays?* GitHub's `X-GitHub-Delivery` id is stored with a unique
   constraint; a repeat is a no-op 200. A captured delivery replayed later therefore adds
   nothing. (GitHub signs no timestamp, so there is no freshness window to check; the
   delivery id is the replay protection.)
4. *Two identical deliveries at the same moment?* Both run `ON CONFLICT DO NOTHING`; the
   database lets exactly one insert. No check-then-insert race.
5. *What if someone has a team's secret?* They can write short validated text to that one
   team's page, and to no other. The owner always has it, so repo activity is information, not
   proof. Rotation is a new app secret, after which every owner copies their new team secret.
6. *Why 202 for an unknown repository instead of 404?* The delivery was authentic; there is
   just nobody to show it to. 2xx stops GitHub from flagging the hook as failing and tells
   a prober nothing about which repositories are connected.
7. *Why receive time instead of the commit timestamp?* Commit dates are set by the author
   (and by rebases); the receive time is honest and orders the list sensibly.
8. *How is it tested without GitHub?* Unit tests for every signature and payload case;
   integration tests call the exported `POST` with real `Request` objects against
   PostgreSQL (valid, bad signature, re-serialised body, 413, 204, 400, 503, 405, replay,
   concurrency, FORMING rule, nothing else written, escaped rendering, no secret in logs);
   Playwright posts a signed mocked delivery to the dev server and checks the page on
   desktop and phone with axe and at 320 px. No real GitHub delivery has been received.

## 17. Live team updates on the team page (F-17)

**What it is**
- When a teammate adds or ticks a task, posts an update, joins, starts the team, submits
  the demo, or repo activity arrives, everyone with the team page open sees it within a
  few seconds, without reloading. A small line says "Live", "Reconnecting…" or "Checking
  for updates every 10 seconds", and
  "Updated just now" after new content arrives. It is not chat: nothing can be sent
  through it.

**How it works**
- **Server-Sent Events (SSE).** SSE is one long HTTP response in which the server writes
  short text events. The browser reads it with `EventSource`. `GET /api/teams/[id]/live`
  is a route handler on the Node.js runtime.
- **Only a version goes through.** Every 3 seconds the stream runs one small query: counts
  and newest times of tasks, updates, members and repo events, a fingerprint of task
  ticks and assignees, the team's status, goal, repository link, `updatedAt` and the
  demo's `updatedAt`. A pure function hashes that into a 32-character code. If the code
  changed, the server sends it. The browser then calls `router.refresh()`: the server
  renders the page again with its normal queries and rules.
- **Why that is safe.** No team text and no chat link ever go through the stream, so the
  stream needs no rules of its own. A signed-out visitor gets the refresh too, but the
  refreshed page still leaves the chat link out for them (Playwright checks this).
- **Clean up.** A comment line every 25 seconds keeps idle connections open. The stream
  ends itself after 50 seconds (D-029). When the browser leaves (the request's abort signal) or
  the stream is cancelled, all timers and listeners are released. A failed query ends the
  stream and is logged with the error name only; the browser reconnects.
- **Client.** The first version is ignored (that is the page already shown). The stream
  is closed while the tab is hidden and opened again when the tab is visible. Once the
  weekend is over the page does not open a stream at all. Without JavaScript nothing
  changes. `router.refresh()` keeps client state, so focus and half-typed form text stay.
- **Reconnect, then poll (D-029).** Many hosts cut a response after about 60 seconds, so
  the server ends each stream at 50 and the page opens the next one after 1 second. After
  3 failed streams in a row (no answer, an error answer, or cut off in under 20 seconds)
  the page asks `GET /api/teams/[id]/live/version` for the same code every 10 seconds, and
  tries a stream again every 2 minutes. A stream that opens but delivers nothing for 10
  seconds (a proxy is holding it back) goes to polling at once.
- **A cap on open streams (D-029).** 4 per signed-in user, 20 per network address for
  signed-out visitors. Above it the server answers 429 and the page polls. The slot is
  taken before the database query and freed in the stream's single `release()`, which every
  way of ending goes through.
- **Random spread (D-029).** Delays vary by up to 20 %, so pages cut off together by a deploy
  do not all come back at the same moments.

**Alternatives rejected**
- *A websocket.* Data goes one way only; a websocket needs its own server and its own
  reconnect logic. SSE is plain HTTP.
- *Sending the changed rows.* Then the stream would need the page's permission rules
  again (chat link, visitors) and its own rendering, which could drift from the page.
- *PostgreSQL `LISTEN/NOTIFY` now.* It needs a trigger or a `NOTIFY` in every write path
  and one extra long-lived connection per server process. For a weekend app with a few
  viewers per team, one indexed query every 3 seconds is simpler and easy to test.
- *Only plain polling from the browser (`fetch` every few seconds).* Works, but every poll
  is a new request; one open stream brings news in 3 seconds instead of 10. It is the
  fallback, not the normal way.

**What could go wrong**
- Many open pages: each one is a connection, a timer and a query every 3 seconds (100
  open pages ≈ 33 queries per second).
- The stream cap is a counter in the memory of one server process. With several processes
  or serverless instances each one counts for itself, so the real cap is higher.
- The signed-out key is the last address in `X-Forwarded-For`. Without a proxy that sets
  this header, a client can write its own value and get around the signed-out cap, or use
  up another address's slots (those visitors then poll).
- The reconnect and polling logic is tested with fake timers and in Playwright on the
  local dev server, not on a real host that cuts connections.
- A proxy that buffers responses would delay events; the headers ask it not to
  (`no-transform`, `X-Accel-Buffering: no`), but that is not checked against a real proxy.
- A profile change (a member's name or picture) does not change the version, so it shows
  only on the next refresh.

**What I would do at scale**
- One shared poller per server process: one query per *team* with open pages, fanned out
  to all its streams, instead of one per page.
- Then `LISTEN/NOTIFY` from the write paths (or a broker such as Redis pub/sub when there
  are several server processes), so nothing polls at all.
- A shared store for the stream counter, and metrics for open streams and query time.

**Likely interview questions**
1. *Why not send the data itself?* Then the stream must know who may see what. Sending
   only a version keeps one source of truth: the page and its queries.
2. *How do you avoid leaking timers?* Every exit path calls one `release()` that clears
   all timers and removes the abort listener. Integration tests abort the request and
   cancel the body, then check that the version loader is not called again.
3. *What if the database is down?* The check throws, the error name is logged, the stream
   ends, and the page reconnects after 1, then 2 seconds, then polls. While polls fail
   too, the line says "Reconnecting…", never "Live".
4. *Why is the version hashed?* It is short and opaque. It says only "something changed",
   never what. The chat link is not even part of the hash input.
5. *How is it tested?* Unit: the version for each kind of change, the SSE lines, the client
   logic with a fake `EventSource`. Integration on PostgreSQL: the version after each kind
   of write; the route with millisecond intervals (content type, first version, new
   version after a write, silence when nothing changed, time limit, abort and cancel,
   failing query, 404, no team text). Playwright on desktop and phone: two signed-in
   members in two browsers, a signed-out visitor, typed text and focus surviving, axe,
   320 px, a blocked stream (the page polls and still updates) and the 429 over the cap.
6. *Why refuse the new stream and not close the oldest?* The closed page would reconnect
   and push out another one, so the pages would take turns forever. A refusal is stable:
   the extra page polls.

## 18. A weekend that has passed (F-18)

**What it is**
- An idea is "missed" when its weekend is over and its team never started. Before this
  feature people could still ask to join it, be accepted, and even start the team, and
  then nobody could add a task. Now the server refuses all three.
- The owner gets one button, "Move to the next weekend", on the idea page and on the
  dashboard. It keeps the team and the pending requests and tells those people.

**How it works**
- **One rule for time.** `isWeekendOver` (Monday 00:00 UTC) is the only definition.
- **Checks under the lock.** Request, accept, start and move all lock the same Team row
  (`SELECT … FOR UPDATE`), then read the state again, then decide. The clock is
  `deps.now()`, so tests can stand one millisecond before or after the end.
- **The client sends no date.** The form has only the idea id. The server works out the
  coming Saturday with a pure function.
- **Two clicks at once.** The second call waits for the lock, then sees a weekend that is
  not over, and is refused. The date moves once and people are told once.
- **Notifications in the same transaction.** Either the date moves and people are told, or
  neither happens.
- **Focus.** After the move the button is gone. The result message takes the focus, so a
  keyboard or screen-reader user does not lose their place.

**Alternatives rejected**
- *Move every missed idea automatically.* The team may not be free next weekend.
- *A date field on the button.* The edit form already has one. One click is the common case.
- *A scheduled job that closes missed ideas.* It needs a scheduler and it loses the team.

**What could go wrong**
- The edit form can also change the date of a missed idea, and it does not notify anyone.
- An old "moved to" notification shows the idea's current date if the date changes again,
  because the text is built when it is read.
- An owner can move the same idea week after week. There is no limit.

**What I would do at scale**
- Store the new date on the notification, so its text never changes.
- Remind the owner on Monday that the idea was missed.

**Likely interview questions**
1. *Why check on the server if the form is hidden?* A page can be old, and a request can be
   made by hand. Hiding a button is not a permission check.
2. *Why check inside the transaction?* A check before the lock can be out of date when the
   write happens. After the lock nobody else can change the team until we commit.
3. *Why can a started team not be moved?* After the start the record is fixed: tasks,
   updates and reliability all belong to that weekend.
4. *What does the migration do?* It adds one value to a PostgreSQL enum. It changes no rows
   and removes nothing.
5. *How is it tested?* Unit: Saturday at week edges and year end. Integration on
   PostgreSQL: each refusal at the end and just after it, each success just before, every
   refused move, exact notifications, two moves at once. Playwright on desktop and phone:
   owner, visitor, member, keyboard only, an old page, axe, 320 px.
