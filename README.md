# ShipWeekend

ShipWeekend helps developers with proven GitHub experience build something together in
one weekend. A developer who passes the GitHub experience gate (account at least 365 days
old, at least 20 merged pull requests, at least 200 contributions in the last 12 months)
posts an idea for an upcoming Saturday with up to three open roles. Other developers ask
to join, and the owner accepts until the team is full (4 people including the owner). The
team sets a goal, builds Saturday and Sunday, publishes a demo in a public gallery, and
afterwards teammates confirm who took part. Those answers become a reliability score on
each public profile.

Signed-in developers with a completed profile also see, in plain sentences, how they fit
each open role: which stack technologies and role skills they have or miss, their
experience level next to the owner's, and how many daytime hours they share with the owner
on that Saturday, summed up as a Strong, Good or Partial fit. Owners see the same reasons
for each pending join request. Nothing is ranked or hidden by it.

A bell in the header shows how many notifications are unread, and `/notifications` lists
them newest first: a request to join your idea, the answer to your request (also when the
idea is closed or the team starts without you), your team starting, and a teammate
submitting the demo. Each links to the idea or team page; you mark them read one by one or
all at once. The count is read on page load, without polling. The three join-request events
(received, accepted, declined) can also be emailed; see [Email](#email).

On `/ideas`, a Search field finds ideas by words in the title, the problem text or the
stack tags (every word must match, case-insensitive); it is kept in the URL as `q` and
combines with the skill, role and date filters and with pagination. Idea cards, the idea
page and the team page say where the weekend is in plain words ("Starts in 3 days",
"Weekend in progress: 1 day 5 hours left", "Ended 2 days ago"), and a started team without
a demo sees how long is left to submit it. All of it is computed on the server in UTC.

A team's page also shows **Repo activity**: pushes, pull requests opened, merged or closed,
and the setup ping, delivered by a GitHub webhook that the team owner adds to the
repository (the Links card shows the steps, the team's own payload URL and, on request, its
own secret). Deliveries are verified with an HMAC signature before anything is read, must
name the team's saved repository, and are stored as a few short fields; the app never calls GitHub for this. It has only
been tested with mocked, signed deliveries: no real GitHub delivery has been received yet.

The team page also **updates itself**. When a teammate adds or ticks a task, posts an
update, joins, starts the team, submits the demo, or repo activity arrives, everyone who
has the page open sees it within a few seconds, without reloading. A small line says
"Live", "Reconnecting…" or "Checking for updates every 10 seconds" and, after new content
arrives, "Updated just now". The page
opens a Server-Sent Events stream (`GET /api/teams/[id]/live`, a long-lived HTTP response
that the server can keep writing to). The stream carries no team content, only a short
code that changes when the team's data changes; the page then asks the server to render
it again, with the same rules as a normal page load. Nothing can be written through the
stream. The server ends each stream after 50 seconds and the page opens the next one. If
streams keep failing or being cut off, the page asks a plain JSON address
(`GET /api/teams/[id]/live/version`) for the code every 10 seconds instead, and tries a
stream again every 2 minutes. One signed-in user can hold 4 streams open, one address of
signed-out visitors 20; above that the page polls too. The count is kept in memory, so it
applies per server process, not across several servers. See `docs/DECISIONS.md` D-025 and
D-029.

**A weekend that has passed (F-18).** If the weekend ends (Monday 00:00 UTC) before the team
starts, the idea is "missed". The server then refuses new requests, accepts and starts, and
the idea is not listed on `/ideas` or the home page. The owner can press "Move to the next
weekend" on the idea page or the dashboard: the date becomes the coming Saturday (UTC), the
team and its pending requests stay, and those people get a notification. A started team can
never be moved.

Stack: Next.js 16.5 (App Router, server actions), React 19, TypeScript (strict),
PostgreSQL 16, Prisma 7 with the `pg` driver adapter, Auth.js v5 (GitHub OAuth plus a
local-only test sign-in), Zod, Tailwind CSS 4, Vitest, Playwright, pnpm.

## Prerequisites

- **Node.js 22** (CI uses 22; `node --version`).
- **pnpm 12** (the version is pinned in `package.json` → `packageManager`; `corepack enable` picks it up).
- **PostgreSQL 16** running locally, with a role that may create databases. The project
  was built against Homebrew PostgreSQL 16 on `localhost:5432` (`brew install postgresql@16`,
  `brew services start postgresql@16`).
- **Docker is not used.** There is no Docker Compose file; the database is a normal local
  PostgreSQL server. (CI uses a `postgres:16` service container that GitHub Actions starts.)
- A GitHub account, only if you want the real GitHub sign-in. Local development works
  without one (see "Signing in locally").

## Setup from a fresh clone

```bash
# 1. Get the code
git clone <repo-url> shipweekend
cd shipweekend

# 2. Environment file: copy the template, then edit the values (see the table below)
cp .env.example .env
#    at minimum set DATABASE_URL, TEST_DATABASE_URL and AUTH_SECRET:
openssl rand -base64 32        # paste the output as AUTH_SECRET in .env

# 3. Create the two databases (names must match DATABASE_URL and TEST_DATABASE_URL)
createdb shipweekend_dev
createdb shipweekend_test       # optional: the Vitest setup creates it if missing

# 4. Install dependencies (postinstall runs `prisma generate` into src/generated/prisma)
pnpm install

# 5. Apply the migrations to the development database
pnpm db:deploy

# 6. Load development data (safe to run again; see "Seed data")
pnpm db:seed

# 7. Start the app on http://localhost:3000
pnpm dev
```

`pnpm db:migrate` (`prisma migrate dev`) is only needed when you change
`prisma/schema.prisma` and want to create a new migration; `pnpm db:deploy` applies the
existing ones without prompting.

## Environment variables

All variables live in `.env` (never committed; `.env.example` holds placeholders only).
The flags are read in `src/config/env.ts`; Prisma reads `DATABASE_URL` through
`prisma.config.ts`.

| Name | What it is for | Required? | Example (placeholder) |
|---|---|---|---|
| `DATABASE_URL` | PostgreSQL connection used by the app and every `pnpm db:*` script. Use a direct URL, not a PgBouncer-style pooled one (D-031). | Yes | `postgresql://postgres:postgres@localhost:5432/shipweekend_dev` |
| `TEST_DATABASE_URL` | Base database for Vitest. Inside a git worktree `.worktrees/<name>` the tests use `<db>_<name>`; Playwright uses `<db>_e2e[_<name>]`. Tests wipe these databases. | Yes for tests | `postgresql://postgres:postgres@localhost:5432/shipweekend_test` |
| `AUTH_SECRET` | Signs and encrypts the Auth.js session cookie (JWT). | Yes | output of `openssl rand -base64 32` |
| `AUTH_URL` | Public URL of the app, used by Auth.js for callbacks. | Yes | `http://localhost:3000` |
| `AUTH_GITHUB_ID` | Client ID of your GitHub OAuth App. | For GitHub sign-in, and always for `pnpm start` | `your-github-oauth-client-id` |
| `AUTH_GITHUB_SECRET` | Client secret of your GitHub OAuth App. | For GitHub sign-in, and always for `pnpm start` | `your-github-oauth-client-secret` |
| `ENABLE_TEST_LOGIN` | `"true"` shows the username-only test sign-in. Needs a development database name; ignored in a production build. | No (default off) | `true` |
| `GITHUB_API_MODE` | `mock` uses deterministic fake GitHub numbers for the gate; anything else (or unset) calls the real GitHub GraphQL API. Always `live` in a production build. | No (default live) | `mock` |
| `GITHUB_WEBHOOK_SECRET` | Key from which the webhook secret of each team is derived (repo activity, D-034). Give it to nobody; it does not work as a webhook secret itself. Must be random; at least 16 characters; unset or shorter → the webhook route answers 503 and the owner sees "Webhook secret is not configured on this server". Changing it changes the secret of every team. Never shown in the UI or logged. | No (feature off without it) | output of `openssl rand -hex 32` |
| `EMAIL_PROVIDER` | Who sends the join-request emails. Unset or `console` prints them in the server log in development. No real provider is built in: in production emails are skipped with one warning. See [Email](#email). | No | `console` |
| `AUTH_TRUST_HOST` | Lets Auth.js take the app's address from the request when `AUTH_URL` is not set. No effect while `AUTH_URL` is set; any text counts as on, even `false`. Leave it unset in production (Playwright sets it for its own server). | No | `true` |
| `TRUSTED_PROXY_HOPS` | How many proxies in front of the app add an address to `X-Forwarded-For` (whole number, 1–10). Used only to find the client address for rate limits. | No (default 1) | `1` |
| `LOG_LEVEL` | Least severe server log lines to write: `debug`, `info`, `warn`, `error`. | No (default `info`) | `warn` |
| `BACKUP_DATABASE_URL`, `RESTORE_DATABASE_URL` | Source and target of `scripts/backup.sh` and `scripts/restore.sh`. Set in the shell for one command, not in `.env`. | Only for those scripts | — |
| `NODE_ENV` | Set by Next.js (`development` for `next dev`, `production` for `next build`/`next start`). Do not set it yourself. The test sign-in does not depend on it in a production build (D-032). | Set automatically | — |
| `E2E_BUILD` | `true` makes `next build` / `next start` use the e2e build. Set by `pnpm build:e2e` and Playwright, cleared by `pnpm build` and `pnpm start`. Do not put it in `.env`. | Set automatically | — |
| `E2E_TARGET` | `prod` makes Playwright test the e2e production build instead of `next dev`. | Set by `pnpm test:e2e:prod` | `prod` |
| `E2E_DATABASE_URL` | Set by `playwright.config.ts` for the e2e global setup. Do not put it in `.env`. | Set automatically | — |
| `PLAYWRIGHT_BROWSERS_PATH` | `0` in the `test:e2e` script, so Chromium lives in `node_modules`. | Set automatically | `0` |
| `CI` | Set by GitHub Actions; Playwright then retries once and forbids `test.only`. | Set automatically | — |

A normal production build (`pnpm build`, then `pnpm start`) refuses to start when `DATABASE_URL`,
`AUTH_SECRET` (at least 32 characters), `AUTH_URL`, `AUTH_GITHUB_ID` or `AUTH_GITHUB_SECRET` is missing or
malformed: the log names them and every request answers 500 (D-035). `pnpm dev` does not check.

## Signing in locally

### Without GitHub: the test sign-in

With `ENABLE_TEST_LOGIN="true"` and `GITHUB_API_MODE="mock"` in `.env`, `/signin` shows a
"Test sign-in" form under the GitHub button: type a username and choose a gate result
(passes / fails / not checked). It creates the user if needed, or signs you in as the
existing user with that username, and writes fixture gate numbers for the result you
chose. The seeded users (`seed-ana`, `seed-hugo`, …) work here: pick the gate option that
matches the user.

The test sign-in **does not work in a production build** (`pnpm build`), whatever the
environment variables say, `NODE_ENV` included: the Auth.js Credentials provider is not
registered, its `authorize` checks again, the form is not rendered, and `/dev/gate-preview`
shows the not-found page. The kind of build is compiled in, not read while the app runs
(`src/config/e2e-build.ts`, decisions D-006 and D-032). `pnpm check:prod-guards` proves it.

It also needs a development database: the name in `DATABASE_URL` must contain `dev`,
`development`, `local` or `test` as a word. Otherwise the test sign-in and mock GitHub are
off, and one line in the server log says why.

**Never expose `next dev` to the internet.** With `ENABLE_TEST_LOGIN="true"`, anyone who can
reach it can sign in as any user, without a password.

To test the production build in a browser there is a separate one, `pnpm build:e2e`, which
has the test sign-in. It is written to `.next-e2e`, shows a banner on every page, and
refuses to build or start unless the database is a test database on this machine and
`AUTH_URL` is local. Serve it with `pnpm start:e2e`, which listens on `localhost` only: the
`AUTH_URL` check does not stop other machines from connecting. **Never deploy it.**

### With real GitHub

1. GitHub → Settings → Developer settings → OAuth Apps → New OAuth App.
2. Homepage URL `http://localhost:3000`; **Authorization callback URL
   `http://localhost:3000/api/auth/callback/github`**.
3. Copy the Client ID into `AUTH_GITHUB_ID`, generate a client secret and put it in
   `AUTH_GITHUB_SECRET`. Set `GITHUB_API_MODE="live"` (or remove it) to run the gate
   against the real API.
4. `pnpm dev`, open `/signin`, "Continue with GitHub".

The app requests the scopes **`read:user user:email`** and nothing else (no `repo`): enough
for the login, account creation date and contribution calendar. The token is stored in
`Account.access_token`, read only on the server, and used only for the gate (see D-011 in
`docs/DECISIONS.md`). Right after a GitHub sign-in the gate check runs in the background;
`/settings/profile` shows the result.

## Seed data

`pnpm db:seed` (`prisma/seed.ts`, also run by `pnpm exec prisma db seed`) fills the
development database with 11 users whose usernames start with `seed-` and eight ideas, one
per stage: open with pending requests, open with one role filled, closed, forming with a
goal, missed (last weekend passed before the team started), started and full (4 members, tasks, updates), shipped last weekend with a demo in the
gallery, and a started team from two weekends ago with participation answers (so profiles
show reliability scores). Dates are computed from the current time, so open ideas (except
the missed one) are always on an upcoming Saturday.

It is idempotent: it deletes every `seed-` user (cascading to their ideas and teams) and
recreates the same rows with the same ids. It also adds notifications that match the seeded
requests, accepts, starts and demos (events from the last day are unread).

Usernames to try with the test sign-in (pick the matching gate option):

| Username | Gate option | What you see |
|---|---|---|
| `seed-ana` | Passes | Owner of an open idea with 3 pending join requests to accept or decline; 3 unread notifications |
| `seed-dan` | Passes | Owner of a forming team with a goal, ready to start |
| `seed-eve` | Passes | Owner of the full, started team (tasks, updates, demo form, 4 repo activity events) |
| `seed-finn` | Passes | Shipped demo in the gallery, reliability score on `/u/seed-finn` |
| `seed-ben` | Passes | "Your request: Pending" on seed-ana's idea; owner of an open idea with one role filled |
| `seed-kai` | Passes | Owner of a missed idea with the "Move to the next weekend" button; member of seed-eve's team; the join form on seed-ben's open idea |
| `seed-hugo` | Fails the gate | Failing gate table on `/settings/profile`, no join form |
| `seed-jo` | Unchecked | Gate not checked yet |

It refuses to run when `NODE_ENV=production` or
when the connected database's name (`SELECT current_database()`) does not contain `dev`,
`development`, `local` or `test` as a word. The summary it prints lists which usernames to
try. Do not create real accounts whose username starts with `seed-`.

## Tests and checks

| Command | What it does |
|---|---|
| `pnpm lint` | ESLint, zero warnings allowed. |
| `pnpm typecheck` | `next typegen` (route types) then `tsc --noEmit`. |
| `pnpm test` | Vitest: unit tests and integration tests against a real PostgreSQL test database (created and migrated automatically; files run one at a time). |
| `pnpm test tests/integration/seed.test.ts` | One file. `pnpm test -t "<name>"` runs tests by name. |
| `pnpm exec playwright install chromium` | One-time browser download (into `node_modules`, because of `PLAYWRIGHT_BROWSERS_PATH=0`). |
| `pnpm test:e2e` | Playwright, projects `desktop` and `phone`. Starts its own `next dev` on a separate port and database with test sign-in and mock GitHub. |
| `pnpm test:e2e:prod` | Builds the e2e production build, then runs the same Playwright suite against it (`next start`). |
| `pnpm check:prod-guards` | Builds normally with every test variable switched on, starts it and checks that the test sign-in and mock GitHub stay off (D-032). |
| `pnpm test:e2e tests/e2e/auth.spec.ts --project=desktop` | One spec, one project. |
| `pnpm test:e2e tests/e2e/full-flow.spec.ts` | The whole product end to end on desktop and phone: sign in, post an idea, join requests (including a gate-failing user refused by the server), accept, set the goal, start, tasks and updates, submit the demo, see it in the gallery and on a profile, then confirm participation after the weekend and read the reliability score. |
| `pnpm test:e2e tests/e2e/a11y-routes.spec.ts` | Accessibility of every route in its main states (signed out, owner, member, requester, non-member, gate-failing, new user, validation errors, not-found): axe with no violations of any impact, no horizontal scroll, one h1, heading order, landmarks and title, at 1280/768 px (desktop) and 390/375/320 px (phone); plus a keyboard-only test of sign-in, posting an idea and sending a join request. |
| `bash scripts/race-loop.sh` | Runs the team-limit race test (`tests/integration/join-race.test.ts`) 20 times in a row and stops at the first failure. `RUNS=5 bash scripts/race-loop.sh` for fewer runs. |
| `pnpm verify` | `lint` → `typecheck` → `test` → `build`. What must pass before a merge (Playwright is run separately). |
| `pnpm build` / `pnpm start` | Production build / serve it. |

Details on test databases, ports and factories: `docs/TESTING.md`.

## Architecture

```mermaid
flowchart LR
  B[Browser] -->|GET page| P["Pages: React Server Components<br/>src/app/**/page.tsx"]
  B -->|form post| A["Server actions (thin)<br/>src/server/actions/*"]
  PX["src/proxy.ts<br/>optimistic redirect for protected paths"] -.-> P
  P --> Q["Queries (read only, explicit select)<br/>src/server/queries/*"]
  A -->|"requireUser(): session user id"| AU["Auth.js v5<br/>src/auth.ts, JWT session"]
  P -->|"getCurrentUser()"| AU
  A -->|"service(actorId, input, deps)"| S["Services: Zod validation,<br/>permission checks, transactions<br/>src/server/services/*"]
  S -->|"createIdea, requestToJoin"| G["GitHub gate<br/>src/server/gate/*<br/>24h cache in User columns"]
  G --> GH["GitHub client (deps.github)<br/>live GraphQL or mock"]
  GH -->|"user's OAuth token"| GHAPI[(api.github.com/graphql)]
  S --> PR["Prisma 7 client + pg adapter<br/>src/server/db.ts"]
  Q --> PR
  AU -->|"Prisma adapter: User, Account"| PR
  AU -->|OAuth| GHO[github.com OAuth]
  PR --> DB[("PostgreSQL 16<br/>unique indexes, CHECK constraints,<br/>Team row lock")]
```

Where the rules live:

- **Validation**: Zod schemas inside each service (`src/server/services/*`, shared pure
  schemas in `src/lib/*`). Forms add HTML hints, but nothing the browser sends is trusted.
- **Permissions**: in the services, using the actor id that the action takes from the
  session. Membership, ownership and team status are read from the database on every
  write. `src/proxy.ts` and hidden forms are conveniences, not security boundaries.
- **The GitHub gate**: `requireEligibleDeveloper` (`src/server/gate/require.ts`) is called
  by the `createIdea` and `requestToJoin` services.
- **Notifications**: written by the services with their transaction client
  (`src/server/services/notifications.ts`), read by `src/server/queries/notifications.ts`.
  Table `Notification` (userId, type, ideaId?, teamId?, actorId?, createdAt, readAt?).
- **Last line of defence**: the database. `unique(roleSlotId)`, `unique(teamId, userId)`,
  `unique(ideaId, userId)` on join requests, `unique(teamId, confirmerId, subjectId)`,
  `CHECK (memberCount BETWEEN 1 AND 4)`, `CHECK (confirmerId <> subjectId)`.
- **Services return a `Result`** (`src/server/result.ts`) for expected failures and take
  `deps = { now, github, email, defer }` so tests can pin the clock, fake GitHub and record emails.

## Project layout

```
prisma/
  schema.prisma          database schema (CHECK constraints are in the migration SQL)
  migrations/            the v1-core schema (D-004) + one per later feature that needed it
  seed.ts, seed/         development seed (guard, data, run)
scripts/race-loop.sh     runs the race test 20 times
scripts/check-prod-guards.ts  proves a normal build has no test sign-in (D-032)
scripts/backup.sh, restore.sh   database dump and restore (docs/BACKUP.md)
src/
  app/                   routes: /, /signin, /onboarding, /settings/profile, /notifications, /unsubscribe, /u/[username],
                         /ideas, /ideas/new, /ideas/[id], /ideas/[id]/edit, /teams/[id],
                         /demos, /demos/[id], /dev/gate-preview (test sign-in only), /api/auth
  auth.ts                Auth.js config (GitHub + test sign-in, JWT sessions)
  proxy.ts               optimistic redirect for protected paths (Next 16 "proxy")
  components/            UI by feature (ideas, join, teams, demos, gate, profile, ...) + ui/ primitives
  config/                limits and constants (gate thresholds, team size, reliability, env flags)
  lib/                   pure helpers (dates, filters, schemas, reliability formula)
  server/
    actions/             thin server actions: session → service → revalidate
    services/            business rules and writes
    queries/             reads for pages
    gate/, github/       experience gate and GitHub clients (live, mock)
    auth/                requireUser, test sign-in helpers
    db.ts, deps.ts, result.ts
  generated/prisma/      generated Prisma client (not committed)
tests/
  unit/, integration/    Vitest (integration tests use the real test database)
  e2e/                   Playwright specs, helpers, worker-scoped pg pool fixture
  factories.ts, setup/   test data factories, database setup and isolation
docs/                    PLAN, DECISIONS, TESTING, DESIGN, notes per feature,
                         SETUP_FOR_HUMAN, INTERVIEW_NOTES
```

## Key trade-offs

| Decision | Chosen | Rejected | Why |
|---|---|---|---|
| 4-member limit under concurrent accepts | `SELECT … FROM "Team" … FOR UPDATE` in a READ COMMITTED transaction, re-check everything under the lock, then insert + increment `memberCount`; unique and CHECK constraints as backstop | SERIALIZABLE isolation with retries; advisory locks; optimistic `UPDATE … WHERE memberCount < 4`; constraints alone | The row lock queues all decisions for one team, so losers get a clear "That role was just filled." instead of retry loops (SERIALIZABLE) or raw constraint errors. Any `UPDATE "Team"` respects a row lock automatically, unlike an advisory lock on a made-up number. The optimistic counter protects the count but not the slot or the PENDING check. Proven by a race test (`join-race.test.ts`, 20 iterations, 20 runs). |
| Sessions | JWT sessions, Prisma adapter still stores `User` and `Account` | Database sessions | Auth.js Credentials (needed for the test sign-in) only works with JWT. Every server-side check re-reads the user from the database, so a JWT for a deleted user counts as signed out. Cost: a session cannot be revoked before it expires. |
| Error handling in services | Typed `Result` (`{ ok, data } \| { ok: false, error: { code, message } }`) for expected failures; unexpected errors are thrown | Throwing for everything; HTTP-style status codes | Expected failures (validation, gate, ownership, conflicts) are part of the contract and are tested directly against PostgreSQL without HTTP. Real bugs still throw and reach the error boundary instead of being disguised as a conflict. |
| GitHub gate cache | Store numbers + result on `User`; reuse PASSED/FAILED for 24 h; GitHub errors become `ERROR`, which blocks but never fails | Checking on every request; keeping the old PASSED on error; turning errors into FAILED | Numbers change slowly and each check costs the user's rate limit. Rendering never waits for GitHub. An outage says nothing about experience, so it must not fail anyone, but it also must not let an expired token pass forever. |
| Reliability score | `round(100 × (1 + Σ w·tookPart) / (2 + Σ w))`, a team counts only with ≥ 2 distinct teammates answering, a repeat teammate weighs 1/k | Plain average of yes votes; owner-only rating; self-report | Two friends cannot produce a score alone, one friend cannot outvote an honest "no", repeating the same friend adds little, and one perfect weekend gives 75–80, not 100. Cost: 2-person teams never count. (D-010) |
| Demo screenshots | Plain `<img>` loaded by the visitor's browser, lazy, fixed 16:9 frame, `referrerPolicy="no-referrer"`, placeholder on error | `next/image` with a wildcard host; downloading and storing images | Screenshot hosts are arbitrary. `next/image` would make our server fetch any URL a user types (open proxy, SSRF risk). |
| Test sign-in | Username-only Credentials provider, only when `ENABLE_TEST_LOGIN=true` **and** the code was compiled as a development or e2e build | A flag that also works in production builds | A production build cannot have it, even if the flag is set by mistake. Cost: Playwright needs its own production build, `pnpm build:e2e`. (D-006, D-032) |
| Tests and the database | Integration tests against a real PostgreSQL per checkout, emptied before each test; no database mocks | Mocking Prisma; SQLite | The rules that matter (row locks, unique/CHECK constraints, cascades, SQLSTATE translation) only exist in PostgreSQL. A mock would pass a broken race fix. Cost: tests need a local PostgreSQL and run file by file. |
| ORM | Prisma 7.10 with `@prisma/adapter-pg` | Prisma 6 (older major); Prisma 8 RC | Newest stable release. The adapter uses a normal `pg.Pool`, and SQLSTATE codes are available on errors for the conflict translation. Cost: the client is ESM-only and generated into `src/generated`, so Playwright uses plain `pg` for test data. (D-003) |
| Local infrastructure | A normal local PostgreSQL 16 server | Docker Compose | Docker was not installed on the build machine. Fewer moving parts; CI uses GitHub's `postgres:16` service instead. Cost: each developer installs PostgreSQL themselves. |
| Browse filters | Search text (`q`), filters (`skill`, `role`, `from`, `to`) and page number in the URL, plain GET form (`next/form`), offset pagination; `q` is `ILIKE` with escaped wildcards on title and problem plus an exact match on the lower-cased stack tags, inside the same `where` as the filters | Client state + fetch; cursor pagination; full-text `tsvector` + GIN or a trigram index for `q` (needs a migration) | Shareable links, back button and no-JavaScript all work; the server renders exactly what the URL says. The data set (upcoming open ideas) is small, and numbered pages need the total anyway; list, count and pages share one `where`, so they cannot disagree. (D-023) |
| Schema rollout | Whole schema in the first migration | One migration per feature | Features were built in parallel branches; none of them needed a migration, so they never conflicted. (D-004) Notifications (F-13) later added the second migration (D-021). |
| Notifications | `Notification` row inserted by `notify(tx, rows)` inside the event's transaction; sentence built at read time; count read on page load | After-commit writes or an outbox + worker; storing rendered text; polling/websockets | A notification exists exactly when its event committed, with no worker or retry. Text never goes stale and copies no user text. Cost: the bell only updates on navigation. (D-021) |
| Rendering | `cacheComponents` off | Next 16 default (Cache Components on) | Almost every page reads the session and database per request, so nothing would be cached, and every read would need a Suspense boundary. (D-002) |

All decisions with their full reasoning: `docs/DECISIONS.md` and `docs/notes/*.md`.
Deploying to production (nothing has been deployed yet): [`docs/DEPLOY.md`](docs/DEPLOY.md).

## Known limits

- **Real GitHub has not been exercised end to end** by the automated tests: sign-in and
  the gate are tested with the test sign-in and a mocked GitHub client (see
  `docs/BLOCKED.md` B-001 and `docs/SETUP_FOR_HUMAN.md`). Whether the merged-PR search
  counts private repositories with `read:user` is unverified; most likely it does not.
- **CI runs on GitHub on every push** and pull request (`.github/workflows/ci.yml`). It never talks to
  real GitHub sign-in, and it deploys nothing.
- **Rate limits cover only some entry points**: sign-in, posting ideas, join requests, the
  GitHub checks, team updates, new tasks, showing the webhook secret, the live routes and the webhook. Profile saves,
  edits, search and public pages have none (see "Rate limits" below).
- **Reliability can be gamed by three colluding people** on one team, or one person with
  several gate-passing GitHub accounts. Silence is never punished.
- **Accessibility is checked by machine and keyboard only**: axe (WCAG 2.0/2.1 A and AA,
  plus 2.2 AA rules such as target size) on every route at 320–1280 px, and keyboard-only
  Playwright tests. No real screen reader (VoiceOver, NVDA) session has been run
  (`docs/notes/11d-a11y.md`).
- **Not built**: chat, video calls, a code editor, payments (never, by design). Live team
  updates are planned after v1-core (`docs/FEATURES.md`).
- **The GitHub webhook has never received a real delivery.** It is tested with mocked,
  signed payloads only; GitHub needs a public URL (`docs/SETUP_FOR_HUMAN.md` §8).
- **No real email has ever been sent.** Only the development console sender exists; a provider
  has to be added first (see [Email](#email)).
- **No re-request** after a decline; one join request per user per idea, ever.
- Light theme only.

## Health

- `GET /health`: 200 `{"status":"ok","checks":{"database":"ok"},"timestamp":"…"}` when the
  database answers, 503 with `"unavailable"` and `"fail"` when it does not within 2 seconds.
  For load balancers and uptime monitors.
- `GET /health/live`: 200 while the process answers; no database. For hosts that restart
  instances when a check fails.

Both are public, never cached, answer `HEAD` too, and say nothing about the cause.

## Logging

Server code logs through `createLogger(scope)` in `src/lib/logger.ts`; ESLint refuses
`console` elsewhere in `src/`. Production writes one JSON object per line to stdout/stderr,
development a readable line. `LOG_LEVEL` sets the threshold. Secrets, tokens, cookies,
signatures, request bodies and email addresses are removed first (`src/lib/log-redact.ts`).
Next.js also prints uncaught errors itself, unredacted, next to our line. See D-031, also for
the time limits on database connections (`src/config/database.ts`).

## Backups

`scripts/backup.sh` and `scripts/restore.sh` dump and restore the database; the procedure,
schedule and a restore drill are in `docs/BACKUP.md`. Nothing runs them automatically, and
they have only been exercised locally.

## Owner dashboard (F-14)

Signed-in users get a private page, **My weekend** (`/dashboard`, "Dashboard" in the
header), that answers "what needs me now": pending join requests across all their ideas
(oldest first, with the requester's fit and Accept / Decline right there, using the same
server actions as the idea page), their ideas with the same state word as the idea badge,
members "2 of 4" and pending count, their teams with stage, goal, tasks done, demo and one
plain next-step sentence ("Set the goal", "Submit the demo before Monday 00:00 UTC",
"Confirm who took part"), and their own requests still waiting. Lists are capped
(`src/config/dashboard.ts`) with "and N more". Data: `src/server/queries/dashboard.ts`
(filtered by the session user id); next step: `src/lib/next-step.ts` (pure, injected
clock). See `docs/DECISIONS.md` D-022.

## Repo activity from a GitHub webhook (F-16)

`POST /api/webhooks/github/<team id>` (`src/app/api/webhooks/github/[teamId]/route.ts`) receives GitHub
`ping`, `push` and `pull_request` deliveries and shows them on `/teams/[id]` under
**Repo activity** (newest 20, public like the repository link). The owner's Links card has
a "Connect repo activity" block with the team's payload URL (`AUTH_URL` + the route), a button
that shows the team's secret, and the steps to add the webhook; setup for the operator is in `docs/SETUP_FOR_HUMAN.md` §8. Pure
helpers: `src/lib/github-webhook.ts`; storage: `src/server/services/repo-events.ts`
(`RepoEvent` table, migration `20261222231925_repo_events`); read:
`src/server/queries/repo-events.ts`. See `docs/DECISIONS.md` D-024 and D-034.

Security notes:

- **Signature first.** The raw body is read once as bytes (capped at 1 MB → 413) and
  `X-Hub-Signature-256` is checked as HMAC SHA-256 with `crypto.timingSafeEqual` before
  any parsing. Missing, wrong, `sha1=` or malformed signatures → 401. No secret configured
  → 503 and nothing stored.
- **One secret per team**, derived from `GITHUB_WEBHOOK_SECRET` and the team id (HKDF) and never
  stored. It can only write to that team. The team's owner gets it with a button (server-side
  owner check, 20 an hour); it is not in the page's HTML and not logged. The app-wide value is
  shown to nobody and is refused as a signature key.
- **Rotation is for all teams at once**: a new `GITHUB_WEBHOOK_SECRET` changes every team's
  secret, and each owner must copy the new one into GitHub. One team's secret cannot be changed alone.
- **An unknown team id gets the same 401 as a wrong signature**, without a query for the team.
- **A valid signature is not enough to write.** The team must be STARTED or SHIPPED and the
  payload's repository must normalise to its saved `repoUrl`; otherwise 202 and nothing stored.
- **Replays are no-ops**: unique `(deliveryId, teamId)` + `ON CONFLICT DO NOTHING` → 200,
  one row, also for concurrent duplicates.
- **Only short, validated text is stored** (login pattern, branch ≤ 255, first commit line
  and PR title ≤ 200, links only if `https://github.com/…`), rendered as React text.
- **No session, cookies or CSRF token** on this route (the signature is the
  authentication); `src/proxy.ts` does not run for `/api`. The route never calls GitHub.

## Rate limits

| What | Limit | Counted per |
|---|---|---|
| Start a GitHub sign-in | 300 in 10 minutes | client address |
| Return from GitHub (OAuth callback) | 300 in 10 minutes | client address |
| Post an idea | 10 an hour | user |
| Request to join | 20 an hour | user |
| Re-check the GitHub gate | 10 an hour, and 60 seconds apart | user |
| Other GitHub checks (opening "Post an idea", posting, joining with an old result) | 10 an hour, and 60 seconds apart after an error | user |
| Post a team update | 30 an hour | user |
| Add a team task | 60 an hour | user |
| Show the team's webhook secret | 20 an hour | user |
| GitHub webhook deliveries | 300 a minute | client address |
| Open or send an unsubscribe link with a wrong token | 60 in 10 minutes; valid links have no limit | client address |
| Open a live stream | 30 a minute (signed out: 150) | user (signed out: client address) |
| Poll for live updates | 60 a minute (signed out: 300) | user (signed out: client address) |

Forms show a message that says when to try again; routes answer 429 with `Retry-After`.
Numbers: `src/config/rate-limits.ts`. Every limited entry point calls `enforceRateLimit`
(`src/server/rate-limit/guard.ts`). Counters live in the `RateLimit` table, so the limits
hold across several server instances. The live and unsubscribe limits are the exception: they
are counted in memory in each server process, because the check would cost more than the work.

**Before going live:** put the app behind a proxy that sets or appends `X-Forwarded-For`,
make sure it cannot be reached around that proxy, and set `TRUSTED_PROXY_HOPS`. Otherwise
the per-address limits can be avoided, or one visitor can use up everybody's. With an invalid
value the server prints an error at start-up and answers every request with 500; a wrong number
shows only as `rate-limit` log lines ("refusing calls", at most one per rule per minute). With
several servers, keep their clocks in sync.

Reasons and rejected options: `docs/DECISIONS.md` D-030. What is not limited:
`docs/notes/22-rate-limiting.md`.

## Email

Three events are emailed as well as shown in the app: a join request received (to the idea
owner), accepted and declined (to the requester). Whoever gets the in-app notification gets the
email, so requests declined because the role was filled, the idea was closed or the team started
are emailed too. The address is the one GitHub gave at sign-in; without one, nothing is sent.

**See emails in development.** Sign in as a seeded user (they have `@example.test` addresses;
other test sign-in users have none), send or answer a join request, and look at the `pnpm dev`
output. Each email is printed line by line under `[email] preview only, not sent`, with the
address masked. The logger hides the token in the unsubscribe link, so that link cannot be opened
from the log; `tests/e2e/email-settings.spec.ts` covers the page.

**Plug in a provider.** `EmailSender` in `src/server/email/sender.ts` has one method, `send`.
Write a sender for the provider, then add a case for its name in `createEmailSender()`, which
reads `EMAIL_PROVIDER`; the comment there lists the steps. It should time out by itself (after 10 seconds the
app gives up on a send anyway), throw when the provider refuses, and pass on `message.headers` (the one-click `List-Unsubscribe` headers).
Until then production logs "emails are skipped" once, sends nothing, and the settings page says
that emails are not available yet.

**Turning emails off.** One switch covers all three: "Email me about join requests" on
`/settings/profile`, on by default. Every email also links to `/unsubscribe`, which works without
signing in. Opening the link changes nothing; the button does. The links are signed with a key
derived from `AUTH_SECRET`, so changing that secret breaks the links in emails already sent.

Emails are sent after the response, once, without retries. If the server stops in between, the
email is lost and the in-app notification remains. See `docs/DECISIONS.md` D-033.
