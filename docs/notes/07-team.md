# Feature 7 — Team page (`/teams/[id]`)

> **Update 2026-12-23 (11d):** the start flow below (step 4 and question 3) describes the
> first version, which relied only on the conditional `UPDATE`. `startTeam` now checks
> ownership outside the lock, then takes the Team row lock with the shared `lockTeam`
> helper (`SELECT … FROM "Team" … FOR UPDATE` with a 5 s `lock_timeout`), re-reads status
> and goal under it, and keeps the conditional `updateMany` as a backstop. A lock timeout
> becomes `CONFLICT` "try again". See `docs/notes/06-join.md` and
> `tests/integration/teams-start-lock.test.ts`.

What it does: one public page per team. Everyone sees the idea, the goal ("By Sunday,
a user can ___"), members, links, tasks and progress updates. The owner can edit the
goal and links and start the team. Members can add, assign and finish tasks and post
updates. Everyone else gets the same page without any forms.

Files: `src/server/services/teams.ts` (rules), `src/server/queries/teams.ts` (read),
`src/server/actions/teams.ts` (thin actions), `src/config/teams.ts` (limits),
`src/app/teams/[id]/*` (page, loading, not-found, error), `src/components/teams/*`.

## Three design decisions

1. **The role comes from the database on every write, not from the page.**
   Each service loads the team together with the actor's `TeamMember` row
   (`members: { where: { userId: actorId } }`) and decides owner / member / outsider
   from that. The action only passes `session.user.id`.
   *Rejected:* trusting the `isOwner` / `isMember` flags the page already computed (or
   a hidden form field). Anything the browser sends can be edited, so it can't be
   used to decide permissions.

2. **Every task id is looked up together with its team id** (`where: { id: taskId, teamId }`).
   A member of team A who sends team A's id with a task id from team B gets
   `NOT_FOUND`. If they send team B's id they get `FORBIDDEN` because they are not a
   member there. So a task or update from another team can't be used either way.
   *Rejected:* looking a task up by id alone and trusting the team id in the form,
   which lets a member of one team edit another team's tasks.

3. **Starting is a conditional update, not read-then-write.**
   `startTeam` checks the rules first so it can return a clear message, then writes with
   `updateMany({ where: { id, status: "FORMING", goal: { not: null } } })`. If two
   clicks race, the database lets only one through (the other updates 0 rows and gets
   `RULE_VIOLATION`). An integration test fires two starts at the same time.
   *Rejected:* a plain `update` after the check. Two requests could both pass the
   check and both write, so `startedAt` would be overwritten.

Smaller choices: settings are a partial update (fields the form doesn't send stay the
same; an empty link clears it); links must start with `https://`, have a host with a
dot and no `user:pass@`; the checkbox sends the *desired* `done` value instead of
"flip it", so a double submit is harmless.

## Request path: "Start the team"

1. **Browser.** The owner clicks the "Start the team" button. It's a `<form>` (from
   `StartTeamForm`, a client component using `useActionState`) with a hidden `teamId`.
   React posts the form to the page URL as a Server Action request.
2. **Proxy** (`src/proxy.ts`). It adds the current path header and passes the request on.
3. **Action** `startTeamAction` (`src/server/actions/teams.ts`). `requireUser()` reads
   the Auth.js session (JWT cookie) and confirms the user exists in the database. A
   signed-out user is redirected to `/signin?callbackUrl=/teams/<id>`. The action then
   calls `startTeam(user.id, { teamId }, getDeps())`.
4. **Service** `startTeam` (`src/server/services/teams.ts`):
   Zod checks `teamId` → `loadAccess` runs one Prisma query for the team plus the
   actor's `TeamMember` row → no team gives `NOT_FOUND`, not the owner gives
   `FORBIDDEN`, not `FORMING` or no goal gives `RULE_VIOLATION` → otherwise a
   conditional `UPDATE "Team" SET status='STARTED', "startedAt"=$now WHERE id=$1 AND
   status='FORMING' AND goal IS NOT NULL`.
5. **PostgreSQL** applies the update, or matches 0 rows if someone else got there first.
6. **Back up.** The service returns a `Result`. The action turns it into
   `{ status, message }`. On success it calls `revalidatePath("/teams/<id>")`. Next sends
   the action result and the re-rendered page in the same response. The badge changes
   to "Building" and the start button disappears. On failure the message is shown in
   a `role="alert"` paragraph.

## Where the permission checks live, and how someone might try to get around them

All checks are in `src/server/services/teams.ts` (`requireRole`, `isTeamMember`,
`findTeamTask`). The page only hides forms to make it easier to use. Hiding forms
isn't what keeps anyone out.

| Attempt | What stops it |
|---|---|
| Call the server action directly (curl / DevTools) without being signed in | `requireUser()` redirects; no service call |
| Signed-in outsider posts a forged form with someone's `teamId` | Service finds no `TeamMember` row for the actor → `FORBIDDEN` |
| Member edits the hidden `taskId` to another team's task | Lookup is `{ id: taskId, teamId }` → `NOT_FOUND` |
| Member changes `teamId` to the other team as well | Not a member there → `FORBIDDEN` |
| Assign a task to a stranger (to put work on their profile) | Assignee must have a `TeamMember` row in the same team → `RULE_VIOLATION` |
| Non-owner member submits the goal or start form | `requireRole(..., "owner")` checks `isOwner` from the database → `FORBIDDEN` |
| Save `javascript:alert(1)` as the repo link to get XSS | Zod refine allows only `https://` with a real host. The page also re-checks before it renders an `href`. React escapes all text |
| Start twice / race two starts | Conditional update; only one wins |
| Send a 10 MB task title | Zod max length (120); Next's body size limit for actions |

Not covered here: rate limiting (no app-wide limiter exists yet), and CSRF, which
Next.js handles for Server Actions by comparing Origin and Host.

## Five likely interview questions

**1. Why put rules in services instead of in the server actions?**
Actions are only a way in. The same rule has to hold no matter how the request
arrives (form, script, a future API route). A service takes plain arguments and a
`deps` object, so I can test it against a real PostgreSQL without HTTP or a browser.
The tests call `startTeam(memberId, ...)` directly and check it returns `FORBIDDEN`
and that the row didn't change.

**2. The page hides the forms from non-members. Isn't that enough?**
No. Hiding is for usability. Server actions are public HTTP endpoints, and anyone can
replay one with any form data. Every service reads the actor's membership from the
`TeamMember` table itself. The tests cover an outsider and a member of a different
team doing every write, and check that nothing was written.

**3. What happens if the owner double-clicks "Start"?**
The button disables while the request is pending. The real protection is in the
database: the write is `UPDATE ... WHERE status = 'FORMING' AND goal IS NOT NULL`.
PostgreSQL takes a row lock for the update, so the second request re-checks the
condition after the first commits, matches 0 rows, and gets "already started". There
is a test that runs two starts in parallel and expects exactly one success.

**4. How do you stop someone storing a dangerous link?**
Validation at the boundary: Zod trims the value, limits it to 300 characters, and
requires a URL that parses, starts with `https://`, has a hostname with a dot, and
has no embedded credentials. That rejects `http:`, `javascript:`, `data:` and plain
garbage. The page checks again before rendering an `href` (defence in depth) and
opens links with `rel="noopener noreferrer"`. There are unit tests for the function
and integration tests for the service.

**5. Why does an unknown team show the not-found page but return HTTP 200?**
The segment has a `loading.tsx`, so Next streams the response: the 200 header is
sent before the page component runs and calls `notFound()`. Next still renders the
not-found UI and adds `<meta name="robots" content="noindex">`, so search engines
don't index it. If a real 404 status mattered (for an API client, say), I'd remove
the loading boundary for this route or look the team up before streaming starts. The
e2e test checks the UI and the noindex tag.
