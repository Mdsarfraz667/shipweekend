# Feature 4 — Post, edit and close an idea

## What it does

A signed-in developer who passes the GitHub experience gate posts an idea: title,
problem, stack tags, a weekend (a Saturday) and 1–3 open roles. The owner can edit the
idea or close it while the team is still forming. Anyone can read the idea page.

Code:

| Layer | File |
|---|---|
| Validation (pure) | `src/lib/ideas-schema.ts` (`ideaInputSchema(now)`), `src/lib/ideas-form.ts` (FormData → input) |
| Rules + writes | `src/server/services/ideas.ts` — `createIdea`, `updateIdea`, `closeIdea` |
| Reads | `src/server/queries/ideas.ts` — `getIdeaDetail`, `isEditable` |
| Thin actions | `src/server/actions/ideas.ts` — `createIdeaAction`, `updateIdeaAction`, `closeIdeaAction` |
| Pages | `src/app/ideas/new`, `src/app/ideas/[id]`, `src/app/ideas/[id]/edit` |
| UI | `src/components/ideas/*` (form, role rows, role list, owner controls, gate notice, `join-section.tsx` placeholder) |
| Limits | `src/config/ideas.ts` |

## Three design decisions

1. **The gate is enforced in the service, not the page.** `createIdea` calls
   `requireEligibleDeveloper` after validation and before any write. The `/ideas/new` page
   also calls it, but only to show a helpful explanation instead of a form that cannot
   succeed. *Rejected:* checking only in the page or the action — a hand-made POST to the
   action, or a gate result that changed after the page loaded, would slip through.
   The e2e test proves this: the form is loaded while the user passes, the gate result is
   flipped to a fresh FAILED (the real guard trusts it without calling GitHub), the
   submit is refused, and browsing by the submit's unique stack tag finds nothing.

2. **Idea, role slots, team and owner membership are created in one transaction.**
   The team (FORMING, `memberCount` 1) and the owner's `TeamMember` row exist from the
   first moment, so later features (join, accept, team page) never deal with "an idea
   without a team". *Rejected:* creating the team lazily when the first person joins —
   simpler insert, but every later feature would need a "no team yet" branch and the
   4-member counter would start in an unclear state.

3. **Weekend is picked from a list of upcoming Saturdays (UTC), and still validated on
   the server.** A `<select>` of the next 26 Saturdays means people cannot pick a Tuesday
   by mistake, and it works without JavaScript. The schema still checks "valid date,
   Saturday, strictly after today, at most 183 days ahead" because the form is not trusted.
   *Rejected:* a free `<input type="date">` — browsers cannot restrict it to Saturdays, so
   most users would hit a validation error first.

Smaller choices: stack is one comma-separated text field (cleaned to lower case, de-duplicated,
charset `a-z 0-9 space + # . -`, ≤ 30 chars each, 1–8 tags); role rows are always three
inputs without JavaScript (empty rows are ignored) and become add/remove buttons once
JavaScript runs; a non-owner who opens `/ideas/<id>/edit` gets the normal 404 page, so the
page does not even confirm who owns what.

## Request path (posting an idea)

1. Browser submits the form on `/ideas/new` (a React form action; works without JavaScript).
2. Next.js runs `createIdeaAction(prevState, formData)` on the server.
3. The action calls `requireUser()` — the user id comes from the Auth.js session cookie,
   never from the form. No session → redirect to `/signin`.
4. `formDataToIdeaInput` turns the form into a plain object (`roleId` / `roleName` pairs
   in order; at most 4 rows read).
5. `createIdea(userId, input, getDeps())`:
   - Zod validates with the current clock (`deps.now()`) → `VALIDATION` + field errors.
   - `requireEligibleDeveloper` (feature 3, `src/server/gate/require.ts`): a fresh PASSED
     passes and a fresh FAILED is `GATE_FAILED` without calling GitHub; UNCHECKED, ERROR or
     a result older than 24 h runs one check through `deps.github` and answers ok /
     `GATE_FAILED` / `GATE_ERROR`. Validation runs first, so invalid input never costs a
     GitHub call.
   - `db.$transaction`: insert `Idea` (+ nested `RoleSlot` rows, positions 0..n-1), insert
     `Team`, insert owner `TeamMember`.
6. Back in the action: on error, return `{ message, code, fieldErrors }`, which the form
   shows next to each field (`aria-invalid`, `aria-describedby`); on success
   `revalidatePath("/ideas")` and `redirect("/ideas/<id>")`.
7. The browser loads `/ideas/<id>`; the page reads `getIdeaDetail` (one Prisma query with
   owner, team and role slots + members) and renders it.

## Where the permission checks live, and how someone might try to get round them

| Check | Where | Bypass attempt and why it fails |
|---|---|---|
| Signed in | `requireUser()` in every action and on `/ideas/new`, `/ideas/[id]/edit`; the proxy is only an early redirect | Calling the action without a cookie → redirect to sign-in, nothing written. |
| Gate passed | `createIdea` (service) | POSTing the action directly, or keeping an old form open after failing the gate → the service re-checks on every submit. |
| Owner only | `updateIdea` / `closeIdea` compare `idea.ownerId` with the session user id | Sending another idea's id to the bound action (it is visible in the page) → `FORBIDDEN`. There is no owner id in the input to forge. |
| Team FORMING, idea OPEN | `loadForOwnerChange` inside the transaction, after `SELECT … FOR UPDATE` on the team row | Editing in a second tab after the team started → `RULE_VIOLATION`. The lock is taken before the checks, so an edit/close and feature 7's `startTeam` (a conditional `UPDATE … WHERE status = 'FORMING'` on the same row) are serialised: whichever commits second sees the other. An integration test holds the lock, starts the team, and proves `updateIdea` / `closeIdea` waited and then refused. |
| Do not delete a filled or requested slot | `planRoleChanges` (service) | Removing the row from the HTML → the server sees the missing id and refuses with the role name. |
| Role ids belong to this idea | `planRoleChanges` | Sending another idea's slot id to rename it → `VALIDATION`. |
| Field limits | Zod schema in the service | Removing `maxLength` in dev tools → server rejects. Oversized role lists are cut to 4 rows before parsing, so they fail "at most 3" cheaply. |

A non-owner who sends invalid input to `updateIdea` gets `FORBIDDEN`, not field errors, so
the response says nothing about the form.

## The gate notice on `/ideas/new`

The page calls the same guard only to choose what to show. The copy lives in
`src/lib/ideas-gate-notice.ts` (unit-tested) and `GateNotice` renders it:

| Guard answer | Notice | Action |
|---|---|---|
| `GATE_FAILED` | "Posting needs a more experienced GitHub account" + the requirements | "Go to profile settings" → `/settings/profile`, which shows each number and what is missing |
| `GATE_ERROR` (or any other code) | "We could not check your GitHub account right now" — "not a pass or a fail and does not count against you" | "Try again" → `/ideas/new`; loading the page runs the check again |

An error is never shown as a failure. e2e covers both (a `gh-error…` user makes the mock
GitHub client fail).

## Five likely interview questions

1. **Why check the gate in the service when the page already hides the form?**
   The page is presentation. Anyone can POST to a server action with curl, and the gate
   result can change between page load and submit. The only place that sees every write
   is the service, so the rule lives there and has its own integration tests through
   `createIdea` with a fake GitHub client: fresh FAILED → `GATE_FAILED` with no GitHub
   call; UNCHECKED/ERROR + GitHub erroring → `GATE_ERROR`; UNCHECKED/ERROR + stats below
   the thresholds → `GATE_FAILED`; stale PASSED + now-failing stats → `GATE_FAILED`
   (each time nothing written); UNCHECKED/ERROR + passing stats → idea created.

2. **How do you stop the owner deleting a role that someone already holds?**
   Inside the update transaction I load every slot with its member and its join-request
   count. Slots missing from the new list are "removed"; if any of them has a member or
   requests the whole update is refused with `RULE_VIOLATION` naming the role. Renaming is
   allowed. The UI also marks such rows as locked, but that is only a hint.

3. **Reordering slots hits `unique(ideaId, position)`. How do you handle it?**
   Postgres checks a non-deferrable unique index per row, so swapping positions 0 and 1
   directly fails half way. I first delete removed slots, then move kept slots to
   negative temporary positions, then write the final positions, then insert new slots —
   all in one transaction, so nobody sees the in-between state.

4. **Why is "today" not allowed even if it is a Saturday?**
   A team needs time to form before the weekend starts. The rule is "strictly after
   today's UTC date", computed from `deps.now()`, so tests can pin the clock (e.g. a
   Saturday 08:00 UTC test proves today is rejected). Everything is UTC to avoid two users
   in different time zones seeing a different "today".

5. **What happens if the database fails half way through creating an idea?**
   All four inserts run in `db.$transaction`, so either all rows exist or none do. The
   error is not caught in the service; it reaches the route's error boundary, which shows
   a retry message. Expected failures (validation, gate, ownership) are returned as a
   typed `Result` instead of thrown.

## Not done here (on purpose)

- Closing an idea does not touch pending join requests; feature 6 decides what happens to
  them (they can no longer be created because the idea is CLOSED).
- No "reopen" action — the plan does not ask for one.
- Editing does not re-check the GitHub gate; the plan only requires ownership + FORMING.
- Owner names on the idea page link to `/u/<username>` (feature 2's public profile, now
  on main; not asserted by the ideas e2e). The "View team page" link goes to
  `/teams/<team id>` (feature 7) and is covered by e2e.
