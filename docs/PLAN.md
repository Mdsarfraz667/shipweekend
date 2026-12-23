# ShipWeekend — Plan

Developers post project ideas, form teams of up to 4, build over one weekend and
publish a demo. The platform handles team formation, accountability (teammate
confirmations) and proof of work (demo gallery).

Stack: Next.js 16 (App Router), TypeScript strict, PostgreSQL 16, Prisma, Tailwind 4,
Auth.js v5 (GitHub), Zod, Vitest, Playwright, GitHub Actions.

---

## 1. Architecture

```
Browser ──▶ Next.js route (RSC page)  ──▶ src/server/queries/*   ──▶ Prisma ──▶ PostgreSQL
        ──▶ Server Action (thin)       ──▶ src/server/services/*  ──▶ Prisma ──▶ PostgreSQL
                 │                              │
                 └─ auth() session ─────────────┴─ src/server/gate/* ──▶ GitHub GraphQL API
```

- **Server actions are thin**: read the session, call one service function, map the
  result to UI state, revalidate. No business rules in actions.
- **Services own every rule**: each takes `(actorId, input, deps)`; validates with Zod,
  checks permission, writes in a transaction. They return a typed `Result`
  (`{ ok: true, data } | { ok: false, error: { code, message } }`) for expected
  failures. This makes them testable against a real PostgreSQL without HTTP.
- **Clock and GitHub client are injected** (`deps.now`, `deps.github`) so tests can pin
  time and mock GitHub.

## 2. Database schema (Prisma)

| Table | Key columns | Constraints / indexes | Why |
|---|---|---|---|
| `User` | id, name, email, image, `username` (GitHub login), `githubId`, bio, `skills text[]`, `experienceLevel` enum, `timezone`, `availability` enum, `profileCompletedAt` | unique(username), unique(githubId), unique(email), GIN(skills) | Profile; skills array is the input for future matching. |
| `User` (gate) | `gateStatus` enum UNCHECKED/PASSED/FAILED/ERROR, `githubCreatedAt`, `gateMergedPrs`, `gateContributions`, `gateCheckedAt`, `gateError` | — | Stored numbers, result and time of check (24h cache). |
| `Account`, `Session`, `VerificationToken` | Auth.js adapter tables | standard | `Account.access_token` holds the GitHub OAuth token used for the gate. Never exposed to the client. |
| `Idea` | id, ownerId, title, problem, `stack text[]`, `weekendDate date` (a Saturday), `status` OPEN/CLOSED, createdAt, updatedAt | idx(status, weekendDate), GIN(stack), idx(ownerId) | Browse filters: open ideas by date, by skill/stack. |
| `RoleSlot` | id, ideaId, name, position | unique(ideaId, position), idx(name) | 1–3 open slots per idea; role filter. |
| `Team` | id, ideaId (1:1), `goal`, repoUrl, chatUrl, `status` FORMING/STARTED/SHIPPED, `memberCount int`, startedAt, shippedAt | unique(ideaId), **CHECK (memberCount BETWEEN 1 AND 4)**, idx(status, shippedAt) | Created together with the idea; owner is member #1. Counter + CHECK is the DB backstop for the 4-member limit. |
| `TeamMember` | id, teamId, userId, roleSlotId?, isOwner, joinedAt | unique(teamId, userId), **unique(roleSlotId)**, idx(userId) | unique(roleSlotId) makes "one member per slot" impossible to break. |
| `JoinRequest` | id, ideaId, roleSlotId, userId, message, status PENDING/ACCEPTED/DECLINED, createdAt, decidedAt | **unique(ideaId, userId)**, idx(ideaId, status) | No duplicate requests per idea, enforced by the DB. |
| `Task` | id, teamId, title, assigneeId?, done, createdById, createdAt | idx(teamId) | Team tasks. |
| `ProgressUpdate` | id, teamId, authorId, body, createdAt | idx(teamId, createdAt) | Short posts; ordered feed (future live updates read the same table). |
| `Demo` | id, teamId (unique), liveUrl, repoUrl, description, screenshotUrl, submittedById, createdAt, updatedAt | unique(teamId), idx(createdAt) | One demo per team; gallery newest first. |
| `ParticipationConfirmation` | id, teamId, confirmerId, subjectId, tookPart bool, createdAt | **unique(teamId, confirmerId, subjectId)**, **CHECK (confirmerId <> subjectId)**, idx(subjectId) | Once per teammate per team; never self. |
| `RepoEvent` (F-16) | id, teamId, deliveryId, `type` enum PING/PUSH/PULL_REQUEST_OPENED/MERGED/CLOSED, actorLogin, branch?, commitCount?, commitMessage?, prNumber?, prTitle?, url?, occurredAt, createdAt | **unique(deliveryId, teamId)**, idx(teamId, occurredAt); FK cascade; CHECKs on commitCount ≥ 0, prNumber > 0, url `https://github.com/%` | Repo activity from the signed GitHub webhook (D-024). |
| `Notification` (F-13) | id, userId, `type` enum, ideaId?, teamId?, actorId?, createdAt, readAt? | idx(userId, readAt, createdAt); FKs cascade, actor SET NULL | In-app notifications, written in the event's transaction (D-021). |

Later phases (not built, not blocked):
- **Webhooks**: built in F-16 (`RepoEvent`, `POST /api/webhooks/github/[teamId]`, D-024, D-034).
- **Matching**: skills/stack are `text[]`, timezone is an IANA string, experience level is an enum — all queryable.
- **Live updates**: `ProgressUpdate`/`Task` have `createdAt` + ids, ready for polling or SSE.

## 3. Pages

| Route | Who can see | Notes |
|---|---|---|
| `/` | everyone | Landing, latest ideas and demos |
| `/signin` | signed-out | GitHub button; test sign-in form only when enabled (dev/Playwright) |
| `/onboarding` | signed-in | First-run profile form |
| `/settings/profile` | signed-in | Edit own profile + GitHub gate panel + re-check button |
| `/u/[username]` | everyone | Public profile, verified badge, shipped projects, reliability |
| `/ideas` | everyone | Browse, filters in URL (`skill`, `role`, `from`, `to`, `page`) |
| `/ideas/new` | signed-in (gate enforced on submit; panel shown if failing) | Post an idea |
| `/ideas/[id]` | everyone | Roles + open/filled; join form (signed-in non-owner); owner: request list |
| `/ideas/[id]/edit` | owner | Edit / close |
| `/teams/[id]` | everyone (read-only for non-members) | Goal, members, links, tasks, updates, repo activity (F-16), demo form, confirmations; owner: webhook connect steps |
| `/demos` | everyone | Gallery, paginated |
| `/demos/[id]` | everyone | Demo detail |
| `/notifications` | signed-in | Own notifications, newest first; mark read (F-13) |
| `POST /api/webhooks/github/[teamId]` | GitHub (no session) | Route handler, one URL and secret per team (D-034): HMAC-signed `ping`/`push`/`pull_request` deliveries → `RepoEvent` (F-16) |
| `GET /api/teams/[id]/live` | everyone (no session; the team page is public) | Route handler: Server-Sent Events stream of an opaque team version only; the page calls `router.refresh()` on a change (F-17, D-025) |

## 4. Server actions and permission checks

| Action | Permission check (server) |
|---|---|
| `updateProfile` | signed in; updates only `session.user.id` (no user id in input) |
| `recheckGate` | signed in; own user only; cooldown 60s |
| `createIdea` | signed in + `requireEligibleDeveloper` |
| `updateIdea` / `closeIdea` | signed in + actor is `idea.ownerId`; team still FORMING |
| `requestToJoin` | signed in + `requireEligibleDeveloper` + not owner + idea OPEN + team FORMING + slot belongs to idea and is free + no existing request (DB unique) |
| `acceptRequest` | signed in + actor is owner; one transaction: lock team row, re-check slot free, `memberCount < 4`, insert member, increment counter, mark request ACCEPTED |
| `declineRequest` | signed in + actor is owner; request PENDING |
| `updateTeamSettings` (goal, repo, chat) | owner only; https URLs |
| `startTeam` | owner only; goal set; status FORMING |
| `addTask` / `toggleTask` / `assignTask` | team member; assignee must be a member |
| `postUpdate` | team member |
| `submitDemo` | team member; team STARTED or SHIPPED; before weekend closes; upsert on teamId |
| `markNotificationRead` / `markAllNotificationsRead` | signed in; conditional update on `userId` from the session; another user's id → NOT_FOUND |
| `recordRepoEvent` (webhook route) | no user: valid `X-Hub-Signature-256` over the raw body with the secret of the team in the URL; that team is STARTED/SHIPPED and the repository matches its `repoUrl`; DB unique(deliveryId, teamId) |
| `revealWebhookSecret` | owner only; 20 an hour (D-034) |
| `confirmParticipation` | team member; subject is another member; weekend ended; team started; once per (team, confirmer, subject) (DB unique + CHECK) |

## 5. GitHub experience gate

Thresholds in `src/config/gate.ts`: account age ≥ 365 days, merged PRs ≥ 20,
contributions (last 12 months) ≥ 200. Cache 24h. Re-check cooldown 60s.

1. User signs in with GitHub (scopes `read:user user:email`). Auth.js stores the token in `Account`.
2. After sign-in and whenever a gated action runs with a stale result, the server calls
   GitHub GraphQL once with the user's token:
   - `viewer { login createdAt contributionsCollection { contributionCalendar { totalContributions } } }`
   - `search(query: "is:pr is:merged author:<login>", type: ISSUE) { issueCount }`
3. Pure function `evaluateGate(stats, now, thresholds)` → PASSED/FAILED + per-check details.
4. Result stored on `User`. `requireEligibleDeveloper(userId)` uses the stored result if
   younger than 24h, otherwise re-checks. Network error / non-2xx / GraphQL error / rate
   limit → `ERROR` status: never passes, never marks failed; UI shows retry.
5. UI: verified badge, or a table of numbers vs thresholds with the gap ("8 more merged PRs").

## 6. 4-member limit under simultaneous accepts

`acceptRequest` runs in a transaction:
1. `SELECT ... FROM "Team" WHERE id = $1 FOR UPDATE` — serialises all accepts for one team.
2. Re-read request (must be PENDING), slot occupancy and `memberCount` under the lock.
3. Insert `TeamMember(roleSlotId)` → **unique(roleSlotId)** backstops slot double-fill.
4. `UPDATE Team SET memberCount = memberCount + 1` → **CHECK (memberCount <= 4)** backstops the limit.
5. Mark request ACCEPTED; decline other pending requests for the same slot.

Race test: many concurrent accepts (several per slot) on real PostgreSQL, invariants
asserted, repeated 20×.

## 7. Feature build order (each: code → tests → full suite → commit → PROGRESS.md)

1. Setup, CI, GitHub sign-in (+ test sign-in), layout, design tokens — test: protected page redirects.
2. Profile + public profile — tests: validation, cannot edit another user.
3. GitHub gate — tests: exact thresholds pass, one-below fails per check, API error → retry, cache reuse, guard blocks.
4. Post/edit/close idea — tests: gate blocks, owner-only edit, past date & >3 roles rejected.
5. Browse/filter/paginate — tests: each filter, combined, empty; Playwright filter → open.
6. Join requests — tests: every rule; race test ×20 on real PostgreSQL.
7. Team page — tests: start needs goal; non-member cannot edit tasks/post; non-owner cannot start.
8. Demo submission — tests: non-member, not-started, invalid URLs, second submit edits.
9. Gallery + shipped projects on profiles — tests: only shipped teams; Playwright gallery → demo → profile.
10. Participation + reliability score — tests: no self, no double, non-member, formula worked examples.
11. Seed, README, a11y/responsive pass, full-flow Playwright, secret scan.
