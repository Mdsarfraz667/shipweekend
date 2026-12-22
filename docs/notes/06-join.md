# Feature 6 — Join requests and the 4-member limit

> **Update 2026-12-23 (11d):** the "Known residual" about `closeIdea` near the end is no
> longer true. `closeIdea` (`src/server/services/ideas.ts`) locks the Team row first
> (`SELECT id FROM "Team" WHERE "ideaId" = … FOR UPDATE` in `loadForOwnerChange`, shared
> with idea edit), so it is serialised with accept, decline and start. Since integration
> part B it also declines every PENDING request of the idea in the same transaction
> (`docs/notes/11b-integration.md`). One difference remains: it does not use `lockTeam`,
> so it waits without the 5-second `lock_timeout`.

Files: `src/server/services/join-requests.ts` (all rules), `src/server/queries/join-requests.ts`,
`src/server/actions/join-requests.ts`, `src/config/join.ts`, `src/components/join/*`,
tests in `tests/integration/join-*.test.ts` and `tests/unit/join-schema.test.ts`,
`scripts/race-loop.sh`.

## The problem in one paragraph

An idea has up to 3 open roles. Its team holds at most 4 people: the owner plus one person per
role. The owner accepts requests. If the owner (or two browser tabs, or a double click) sends
several "accept" clicks at the same moment, every one of them may read "slot free, 3 members"
before any of them writes. Without care, two people end up in one role, or a fifth person joins.

## The approach we chose: lock the team row, re-check, then let constraints catch the rest

`acceptRequest` runs in one READ COMMITTED transaction:

1. `SELECT … FROM "Team" WHERE id = $1 FOR UPDATE`. Only one transaction can hold this row
   lock, so every accept (and decline) for the same team runs one after another. Other teams
   are not affected. Before the lock, `lock_timeout` is set for this transaction only
   (`set_config('lock_timeout', '5000ms', true)`), so a stuck wait ends with a clear error
   instead of hanging.
2. Under the lock, read everything again: the request (must be PENDING), that the actor owns
   the idea, the idea is OPEN, the team is FORMING, the slot belongs to the idea and is empty,
   and the team has fewer than 4 people. "Fewer than 4" uses the larger of `memberCount` and a
   real `COUNT(*)` of member rows, so a drifted counter cannot let a fifth person in. In READ
   COMMITTED every statement sees the latest committed data, so these reads see whatever the
   previous lock holder committed.
3. Insert the `TeamMember` with its `roleSlotId`.
4. `memberCount = memberCount + 1`.
5. Mark the request ACCEPTED (`UPDATE … WHERE id = $1 AND status = 'PENDING'`; if 0 rows
   changed, roll back), decline other pending requests for the same slot, and when the team
   is now full, decline every other pending request for the idea.

If any statement fails, Prisma rolls the whole transaction back, so there is never a partial
write. The error is translated (below) into a typed `Result`.

### Why this one

- It is the design in PLAN §6, it is easy to explain, and it is deterministic: the losers get a
  clear business answer ("That role was just filled.") instead of a retry loop.
- Accepts for one team are rare and fast (a few milliseconds), so making them wait in line
  costs nothing users would notice.
- The constraints are still there as a second line of defence if a future code path forgets
  the lock.

### Alternatives we rejected

| Option | Why not |
|---|---|
| **SERIALIZABLE isolation + retry** | Correct, but losers fail with serialization errors (40001) that must be retried in a loop; the code becomes "try up to N times", harder to test and reason about, and under load it can retry many times. The row lock gives the same safety with no retries. |
| **Advisory locks** (`pg_advisory_xact_lock(hash(teamId))`) | Works, but the lock is on a made-up number, not on the data. Other code that changes the team (start team, close idea) would have to know to take the same advisory lock. A row lock on `Team` is automatically respected by any `UPDATE "Team"`. |
| **Optimistic counter** (`UPDATE "Team" SET memberCount = memberCount + 1 WHERE id = $1 AND memberCount < 4`) | Protects the count but not the slot: two accepts for the same slot both see a free slot, and only the unique index stops the second. It also does not protect the "request still PENDING" check. You end up relying on constraint errors for normal control flow. |
| **Constraints only** | The database would never hold bad data, but every race would surface as a raw unique/check violation. That is a backstop, not a design: the UI message would be vague and the rules that cannot be constraints (owner only, team still FORMING, request still PENDING) would be unprotected. |

## What each database constraint backstops

| Constraint | Stops | Translated to |
|---|---|---|
| `JoinRequest unique(ideaId, userId)` | Two requests from one person for one idea (e.g. double submit that races past the service check). | `CONFLICT` "You have already requested to join this idea." |
| `TeamMember unique(roleSlotId)` | Two members in one role. | `CONFLICT` "That role was just filled." |
| `TeamMember unique(teamId, userId)` | The same person joining twice. | `CONFLICT` |
| `Team CHECK (memberCount BETWEEN 1 AND 4)` | A fifth member being counted. | `RULE_VIOLATION` "This team is already full." |
| Foreign keys | Requests for deleted ideas/roles. | `NOT_FOUND` |

Lock timeout (55P03), deadlock (40P01), serialization failure (40001), Prisma write conflict
(P2034) and an expired interactive transaction (P2028) become `CONFLICT` "Someone else is
updating this team right now. Please try again." Anything else is re-thrown (a real bug must
not be disguised as a conflict); the server action logs it and shows a generic message.

The SQLSTATE comes from `error.meta.driverAdapterError.cause.originalCode` on the Prisma error
(Prisma 7 + `@prisma/adapter-pg`; checked by experiment, see `tests/integration/join-errors.test.ts`
which provokes each case against the real database). Note: a CHECK violation arrives as Prisma
code `P2039` with SQLSTATE 23514, a unique violation as `P2002`/23505, a raw-query failure as `P2010`.

## "Accept", step by step

1. Owner clicks **Accept** in `OwnerRequestList`. The form posts to `acceptRequestAction(requestId, ideaId)`
   (the ids are bound on the page; no user id is sent).
2. The action calls `requireUser()` (redirects to sign-in if there is no session) and then
   `acceptRequest(user.id, requestId, getDeps())`.
3. The service validates the id (Zod), reads the request outside any transaction and rejects a
   non-owner immediately with `FORBIDDEN` (so strangers never take the team lock).
4. It opens the transaction (`maxWait` 10 s for a pool connection, `timeout` 15 s overall) and
   runs steps 1–5 above. The owner check is repeated inside the transaction.
5. The service returns `{ ok: true, data: { teamId, memberCount, teamFull, … } }` or a typed error.
6. The action revalidates `/ideas/<id>` (and `/teams/<teamId>` on success) and returns form state;
   the row shows "That role was just filled." in a `role="alert"` paragraph on conflict.

## Where permission checks live, and how someone might try to bypass them

All rules are in `src/server/services/join-requests.ts`. The UI (`JoinSection`) only decides what
to *show*; it is not a security boundary.

- **Forging the user**: actions never accept a user id; the actor is always the session user.
- **Calling the action directly** (server actions are public POST endpoints): the service checks
  everything again — gate, ownership, statuses, slot, team size.
- **Accepting someone else's request id**: the service compares the idea's `ownerId` with the
  actor, both before and inside the transaction → `FORBIDDEN`.
- **Requester accepting their own request**: same check; the requester is not the owner.
- **Requesting a role from another idea** (mixing ids): the slot's `ideaId` must equal the idea → `NOT_FOUND`.
- **Double submit / two tabs**: request uniqueness is enforced by the DB unique index, accepts by the team lock.
- **Skipping the GitHub gate**: `requireEligibleDeveloper` runs in the service on every request.
- **Racing a decline against an accept**: decline takes the same team lock and only updates a
  row that is still PENDING, so exactly one wins (tested).
- **Reading other people's requests**: `getJoinRequestsForOwner` returns `null` unless the viewer is the owner.

## Decisions made without the owner (simplest reasonable option)

- **No re-request after a decline.** The DB allows one row per (idea, user); keeping that row
  as history is simpler than deleting or reusing it. The requester sees "Declined … you cannot
  request this idea again."
- **Message is optional**, trimmed, at most 300 characters; empty becomes `null`.
- **Error codes**: owner/member/closed/started/full → `RULE_VIOLATION`; duplicate, filled slot,
  already decided, busy → `CONFLICT`; unknown idea/role/request or a role from another idea →
  `NOT_FOUND`; non-owner accept/decline → `FORBIDDEN`.
- **Accept does not re-check the requester's GitHub gate**; it was checked when they requested.
- **Accept requires the idea OPEN and team FORMING.** Declining is allowed at any time while pending.
- **Lock timeout 5 s, pool wait 10 s, transaction cap 15 s** (`src/config/join.ts`). Raised from
  3/5/10 s after seeing the shared dev machine at load average ~37 on 8 cores.
- **The viewer's gate status for the UI is read from the stored column** (no GitHub call while
  rendering). The service still runs the real gate on submit: `requireEligibleDeveloper`
  (feature 3) lets a fresh PASSED through, rejects a fresh FAILED with `GATE_FAILED`, and for
  UNCHECKED / ERROR / stale runs **one** GitHub check and answers ok / `GATE_FAILED` /
  `GATE_ERROR`. So `JoinSection` shows the profile link only for a stored FAILED; for
  UNCHECKED or ERROR it shows the form with a note ("we will check your GitHub experience when
  you send the request"), and the form shows the gate message if the check fails or errors.
  `tests/integration/join-request.test.ts` covers each path (erroring client, throwing client,
  stats below thresholds, passing stats, fresh FAILED without a GitHub call).
- **`startTeam` takes the same lock** (`SELECT … FROM "Team" … FOR UPDATE`, shared `lockTeam`
  helper and transaction settings exported from the join service). It re-reads status and goal
  under the lock, keeps its conditional update as a backstop, and a lock wait past 5 s returns
  `CONFLICT` "try again". Start and accept for one team now run strictly one after the other:
  an accept queued behind a start sees STARTED and adds nobody; an accept queued before a start
  joins while FORMING, then the start succeeds. `tests/integration/teams-start-lock.test.ts`
  queues both orders behind a held lock (checked in `pg_stat_activity`, including that start
  waits on the `FOR UPDATE` itself) and runs 20 concurrent start+accept iterations. Before this
  change accept already re-read status under its own lock, so the data was safe, but start
  blocked only on its final UPDATE; now every change to a team's state takes the row lock first.
- **Known residual**: `closeIdea` (another feature) updates `Idea`, not `Team`, so it does not
  wait for the team lock. An accept that already passed the "idea OPEN" check can commit just
  after a close. If that matters, `closeIdea` should also `SELECT … FROM "Team" … FOR UPDATE`.

## How we know the race test really races

- The Prisma client in `src/server/db.ts` uses `PrismaPg({ connectionString })`, which creates a
  `pg.Pool` with the default `max: 10` (read in `node_modules/@prisma/adapter-pg` and
  `node_modules/pg/lib/defaults.js`). Each interactive transaction holds one pooled connection,
  so up to 10 accepts are inside PostgreSQL at the same time; the rest wait for a connection
  (`maxWait`).
- On even iterations, the test holds the team row lock from a separate connection, fires all
  accepts, and polls `pg_stat_activity` until PostgreSQL reports backends waiting with
  `wait_event_type = 'Lock'`. It asserts at least 2 were seen; in practice it saw **10 waiting
  backends every time** (all pooled connections blocked on the same row at once), then releases
  the lock so they all compete together. Odd iterations run without the gate.
- `tests/integration/join-errors.test.ts` also shows the lock is real: while another connection
  holds the team row, accept and decline wait and then return `CONFLICT` with nothing written.

## Five interview questions

**1. Why lock the Team row and not the RoleSlot row?**
The limit is about the team as a whole (4 people), not one slot. Locking per slot would let
accepts for different slots run in parallel and both pass "3 members, room for one more".
Locking the team serialises every decision that changes membership for that team, which is
exactly the scope of the invariant. Different teams still run in parallel.

**2. If you have the lock, why keep the unique index and CHECK constraint?**
Defence in depth. The lock protects only code paths that take it. A future feature, a script,
or a manual SQL fix might not. The constraints make the bad states impossible to store, and our
error translation turns them into clean `CONFLICT`/`RULE_VIOLATION` results.

**3. What isolation level do you use, and why is READ COMMITTED enough?**
READ COMMITTED. After `FOR UPDATE` returns, each following statement takes a fresh snapshot, so
it sees what the previous lock holder committed. With all writers serialised on the same row,
there is no anomaly left for a stricter level to prevent. SERIALIZABLE would add retries
without adding safety here.

**4. How do you prove your concurrency test actually ran concurrently?**
I hold the lock from another connection and wait until `pg_stat_activity` shows the accept
transactions blocked on it (10 at once, the pool size), then release. That is evidence from
PostgreSQL itself, not from timing in JavaScript. The test runs 20 iterations per scenario and
the file is run 20 times by `scripts/race-loop.sh`.

**5. What happens to the user whose accept loses the race?**
Their transaction waits for the lock, re-reads, sees the slot is taken (or their request was
auto-declined by the winner) and returns `CONFLICT` "That role was just filled." without writing
anything. The action revalidates the page, so the list refreshes to show the new state. If the
wait exceeds 5 s, they get "please try again" instead of a hung request.
