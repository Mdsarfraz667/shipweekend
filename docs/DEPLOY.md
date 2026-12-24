# Deploying ShipWeekend

For the person who puts the app on a server and keeps it running. You do not need to know the
code.

**Nothing has ever been deployed.** This guide was checked against the code, and many steps were
tried on one Mac with a local production build and a throwaway PostgreSQL 16 (24 December 2026).
No hosting provider, real domain, HTTPS certificate or real GitHub sign-in was involved. Anything
that could not be checked says "not verified"; section 13 lists it all.

Placeholders look like `<your-domain>`. Replace them, including the angle brackets.

Contents: [1 What you need](#1-what-you-need) ·
[2 Environment variables](#2-environment-variables) ·
[3 GitHub OAuth app](#3-the-production-github-oauth-app) ·
[4 Webhook](#4-the-github-webhook) ·
[5 Database](#5-database) ·
[6 Build and start](#6-build-and-start) ·
[7 Behind a proxy](#7-behind-a-proxy) ·
[8 Health and logs](#8-health-and-logs) ·
[9 Email](#9-email) ·
[10 Security](#10-security-notes) ·
[11 Go-live checklist](#11-go-live-checklist) ·
[12 Rollback](#12-rollback) ·
[13 Not verified](#13-not-verified-and-known-limits)

## 1. What you need

| Need | Version | Where that comes from |
|---|---|---|
| Node.js | 22 (22.12 or newer) | CI uses 22. `package.json` has no `engines` field and there is no `.nvmrc`; the lower limit is Prisma's own requirement |
| pnpm | 12.23.0 | `packageManager` in `package.json` |
| PostgreSQL | 16 | CI and all tests use 16; other versions are not verified |
| A long-running Node server | `pnpm build`, then `pnpm start` | See below |
| A reverse proxy with HTTPS | any | The server in front of the app that visitors connect to. `next start` serves plain HTTP |
| Outgoing HTTPS from the server | | `github.com` and `api.github.com` (sign-in, gate check), `avatars.githubusercontent.com` (profile pictures) |

The **gate** is the check of a developer's GitHub experience: account age, merged pull requests and
contributions. Users must pass it to post an idea or ask to join one.

**Serverless and edge platforms.** The app was built for one or more long-running Node processes.
It relies on things that a serverless or edge platform may not give:

- **A response that stays open for 50 seconds.** A team page keeps a Server-Sent Events stream open
  (one HTTP response that the server keeps writing to). The server ends each stream after 50
  seconds and the page opens the next one. If streams fail or are cut, the page asks for news every
  10 seconds instead, so it still works, only slower (D-029).
- **Memory shared between requests.** The number of open streams, the live-page rate limits and the
  limit on wrong unsubscribe links are counted in each process. With many short-lived processes
  they hardly apply. The other rate limits are in PostgreSQL and hold everywhere (D-030).
- **Work after the response.** The gate check after sign-in and all emails run after the response
  has been sent (`after()` in Next.js). If the platform freezes or stops the process at that
  moment, that work is lost. There is no retry.

No platform was tested, so this guide recommends none.

D-029 and similar are numbered decisions in [DECISIONS.md](DECISIONS.md).

## 2. Environment variables

Set these in your host's secret store or environment settings, not in a file in the repository.
**Build** means the value is needed by `pnpm build`; **run** means it is read while the app runs.
No value in the first table is copied into the build, so one build can be used with different
values.

**The start-up check.** When a build made with `pnpm build` starts, it checks `DATABASE_URL`,
`AUTH_SECRET`, `AUTH_URL`, `AUTH_GITHUB_ID`, `AUTH_GITHUB_SECRET` and `TRUSTED_PROXY_HOPS` (D-035). If one
of the first five is missing or unusable, the app **refuses to start**:

- The log has one line that names every one of those five that is wrong, never its value:

  ```
  Failed to prepare server Error: … Refusing to start: AUTH_SECRET is not set: it must be a random value of at least 32 characters (openssl rand -base64 32); AUTH_GITHUB_ID is not set: it must be the client ID of the GitHub OAuth app.
  ```
- **The process does not end, and Next.js has already printed `Ready`.** Every address answers 500,
  `/health` and `/health/live` too. Correct the variables and restart.

A wrong `TRUSTED_PROXY_HOPS` does the same with its own message, which appears once the first five are
right. The check looks only at the form. It cannot know whether GitHub accepts the client ID and secret,
or whether the database answers. `pnpm build` does not run it.

### Variables to set in production

| Name | Required | What it does | Form | Missing or invalid | When |
|---|---|---|---|---|---|
| `DATABASE_URL` | Yes | PostgreSQL connection of the app, the build and `pnpm db:*` | `postgresql://<user>:<password>@<host>:5432/<database>?sslmode=verify-full` | Missing, or not a `postgresql://` URL: the app refuses to start. Missing: `pnpm build` and `pnpm db:deploy` ("Connection url is empty") fail too. Right form but unreachable: the app starts, `/health` answers 503 and `/health/live` 200 | Build and run |
| `AUTH_SECRET` | Yes | Encrypts the session cookie. Keys for unsubscribe links and for stored client addresses are derived from it | output of `openssl rand -base64 32` | Missing, shorter than 32 characters, or the placeholder from `.env.example`: the app refuses to start. A long value that is easy to guess is **not** detected | Run |
| `AUTH_URL` | Yes | The public address. Used for the OAuth callback, for links in emails and for the webhook payload URL shown to team owners. `https://` turns on Secure cookies | `https://<your-domain>` (no path) | Missing, without `https://`, or with a path: the app refuses to start. `http://` is accepted only for `localhost`, `127.0.0.1` and `[::1]`, to try a build on your own machine. A wrong but well-formed address is **not** detected | Run |
| `AUTH_GITHUB_ID` | Yes | Client ID of the production OAuth app | text from GitHub | Missing: the app refuses to start. A wrong value is **not** detected; GitHub should show an error page (not verified) | Run |
| `AUTH_GITHUB_SECRET` | Yes | Client secret of the production OAuth app | text from GitHub | Missing: the app refuses to start. A wrong value is **not** detected; GitHub should refuse the last step of sign-in (not verified) | Run |
| `GITHUB_WEBHOOK_SECRET` | For repo activity | The value from which every team's webhook secret is calculated (section 4). Give it to nobody | output of `openssl rand -hex 32` | Missing or shorter than 16 characters: the app starts, the webhook answers 503 and team owners read "Webhook secret is not configured on this server". Too short also logs one warning at start, `webhooks are off`. A weak value is **not** detected | Run |
| `TRUSTED_PROXY_HOPS` | If not 1 | How many of your proxies add an address to `X-Forwarded-For` (section 7) | `1` | Missing or empty: 1. Not a whole number from 1 to 10: an error is printed and **every** request answers 500, health checks too. A wrong number in that range is not detected | Run |
| `LOG_LEVEL` | No | Least severe log line to write | `debug`, `info`, `warn` or `error` | Missing or unknown: `info`, without a message | Run |
| `EMAIL_PROVIDER` | No | Chooses the email sender. None exists for production yet (section 9) | leave unset | Any value in production: no email is sent, one warning is logged | Run |
| `NODE_ENV` | Leave unset | Next.js sets `production` for `next build` and `next start` | `production` | Any other value: see the next table | Build and run |
| `PORT` | No | Port of `next start` (read by Next.js) | `3000` | 3000 | Run |
| `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` | Only if each server makes its own build | Read by Next.js, which makes a new key in each build. Servers with different keys refuse each other's forms. Not needed when all servers run the same build | base64 of 16, 24 or 32 random bytes | A key is generated in the build | Build |

Only for the two backup scripts, set in the shell for one command ([BACKUP.md](BACKUP.md)):

| Name | Required | What it does | Form | Missing or invalid |
|---|---|---|---|---|
| `BACKUP_DATABASE_URL` | For `scripts/backup.sh` | Database to dump | `postgresql://…` | The script stops with an error and does not print the value |
| `RESTORE_DATABASE_URL` | For `scripts/restore.sh` | Empty database to restore into | `postgresql://…` | The same |

### Variables that must NOT be set in production

| Name | Why not |
|---|---|
| `NODE_ENV=development` (or `test`) | `next start` accepts it and only prints a warning. It does **not** turn on the test sign-in: that is not in a normal build. But log lines are then no longer JSON, the texts of join-request emails are written to the log, and the seed loses one of its two safeguards |
| `ENABLE_TEST_LOGIN` | Turns on sign-in with only a username, in development and e2e builds. It does nothing in a build made with `pnpm build` (section 6). Leave it out all the same, so that nobody depends on it |
| `GITHUB_API_MODE` | `mock` invents gate results. It does nothing in a build made with `pnpm build`, which always asks the real GitHub |
| `E2E_BUILD`, `E2E_TARGET` | For the browser tests. `E2E_BUILD=true` makes `next build` and `next start` use the e2e build (section 6). `pnpm build` and `pnpm start` clear it; the `next` commands run directly do not |
| `APP_BUILD_KIND` | Not a setting. The build writes the kind of build into the compiled code under this name. A value set at run time does nothing |
| `AUTH_TRUST_HOST` | Has no effect when `AUTH_URL` is set. The app does not start without `AUTH_URL`, so it is of no use |
| `AUTH_SECRET_1`, `AUTH_SECRET_2`, `AUTH_SECRET_3` | Auth.js reads them only when `AUTH_SECRET` is unset, and the app's own code needs `AUTH_SECRET`. They do not give a gradual change of secret |
| `NEXTAUTH_URL`, `NEXTAUTH_SECRET` | Old names. The app does not start with only these set |
| `AUTH_GITHUB_ISSUER`, `AUTH_REDIRECT_PROXY_URL` | Auth.js options that this app does not use. Not verified |

### Test and CI only

`TEST_DATABASE_URL`, `E2E_DATABASE_URL`, `PLAYWRIGHT_BROWSERS_PATH` and `CI` are used by the tests
and GitHub Actions. Do not set the two database ones on a server: **the tests empty those databases.**

## 3. The production GitHub OAuth app

An OAuth app is the entry at GitHub that lets people sign in to your site with their GitHub
account. Use a separate one for production, not the development one.

1. GitHub → Settings → Developer settings → OAuth Apps → New OAuth App.
2. Homepage URL: `https://<your-domain>`
3. **Authorization callback URL**, exactly:

   ```
   https://<your-domain>/api/auth/callback/github
   ```

   The host must be the one in `AUTH_URL`. A local production build sent GitHub this address.
4. Copy the Client ID into `AUTH_GITHUB_ID`.
5. Press "Generate a new client secret". GitHub shows it once. Put it straight into the host's
   secret store as `AUTH_GITHUB_SECRET`. Do not send it by chat or email.

**What the app asks for:** `read:user user:email`, nothing else.

| Scope | Why |
|---|---|
| `read:user` | Login, account creation date and contribution count, for the gate |
| `user:email` | The address for join-request emails, when the profile shows none |

It never asks for access to repositories. Merged pull requests in private repositories are most
likely not counted (not verified). Each user's GitHub token is stored unencrypted in the database,
in `Account.access_token`, so treat the database and its backups as secrets.

**The development app's client secret must be regenerated.** It was shown on a screen in December
2026 and counts as exposed ([PROGRESS.md](PROGRESS.md), first note). Steps:
[SETUP_FOR_HUMAN.md](SETUP_FOR_HUMAN.md), item 1.

**Real GitHub sign-in has never been done end to end** ([BLOCKED.md](BLOCKED.md), B-001). All tests
use the test sign-in and a fake GitHub. So this is a go-live step of its own. On the deployed site:

1. Open `https://<your-domain>/signin` and press "Continue with GitHub". GitHub should ask only for
   profile data and email addresses.
2. Accept. You should come back to `https://<your-domain>`. A new user lands on `/onboarding`.
3. In the browser's developer tools, look at the cookies. `__Secure-authjs.session-token` must be
   there, marked **Secure** and **HttpOnly**.
4. Open `/settings/profile`. The GitHub panel must show your real numbers. The check runs just after
   sign-in, so reload after some seconds. If it says GitHub could not be reached, look for log
   lines with `"scope":"gate"`.
5. Complete the profile and open `/u/<your-github-login>`: your profile must show.

## 4. The GitHub webhook

A webhook is a call that GitHub makes to your site when something happens in a repository. Here it
fills "Repo activity" on a team's page with pushes and pull requests. It is optional; without it
the rest of the app works.

Each team has its own address and its own secret (D-034):

| | Who has it | What it is |
|---|---|---|
| `GITHUB_WEBHOOK_SECRET` | Only you, on the server | The app-wide value from which every team's secret is calculated |
| The team's secret | The owner of that team | 64 characters, calculated from the value above and the team id. Not stored |

**Address of a team:** `https://<your-domain>/api/webhooks/github/<team id>` (POST only). The team id is
the last part of the team page's address, `/teams/<team id>`. The older address without a team id
answers 404.

### Set the app-wide value

```bash
openssl rand -hex 32
```

Put the output into `GITHUB_WEBHOOK_SECRET` and restart the app.

- **Give this value to nobody and never paste it into GitHub.** Whoever has it can calculate the
  secret of every team. As a webhook secret it does not work: such calls answer 401.
- **Use the long random output, not a phrase.** The app accepts any 16 characters and cannot tell a
  weak value. But every owner knows one secret calculated from it, and can test guesses on their own
  computer without you noticing. A guessable value would give them the secrets of all teams.
- **Replace a value that was ever shared**, also one given to a team owner under the older design.
  See "Change the secret" below.
- `AUTH_URL` must be the public address of the site: the payload URL shown to owners is built from it.

### Add the webhook in a repository

The team's owner does this; you do not need to send them anything.

1. On the team page, under Links, save the repository link. The block "Connect repo activity" then
   shows the payload URL. Only the owner sees this block.
2. Press "Show webhook secret" and copy the secret. The app checks on the server that this person is
   the owner. It shows the secret at most 20 times an hour per user.
3. On GitHub: repository → Settings → Webhooks → Add webhook:

| Field | Value |
|---|---|
| Payload URL | copied from the block: `https://<your-domain>/api/webhooks/github/<team id>` |
| Content type | `application/json` (the other type answers 400) |
| Secret | the team's secret from step 2 |
| Events | "Let me select individual events": **Pushes** and **Pull requests** only |

GitHub also sends a `ping` when the webhook is created. Two teams that share a repository each add
their own webhook.

### What the endpoint answers

| Answer | Meaning |
|---|---|
| 201 `recorded` | Stored and shown on the team page |
| 200 `duplicate` | This team already has this delivery |
| 202 `ignored` | Signature correct, but the team has not **started**, its saved repository link is another one, or the team no longer exists |
| 204 | An event or action the app does not show, for example a tag |
| 400 | Not the JSON that GitHub sends for this event, or no valid delivery id |
| 401 | Signature missing or wrong: another secret than this team's, or a wrong team id in the address |
| 404 | The address has no team id |
| 405 | Not a POST |
| 413 | Body above 1 MB |
| 429 | More than 300 calls in a minute from one address; see the `Retry-After` header |
| 500 | Unexpected error; see the log |
| 503 `Webhook is not configured.` | `GITHUB_WEBHOOK_SECRET` is missing or shorter than 16 characters |
| 503 `Busy. Please redeliver.` | The database was busy. Use "Redeliver" |

An unknown team id answers 401 like a wrong secret, so the address does not reveal which teams exist.

### Test it

On GitHub open the webhook → "Recent Deliveries" → a delivery → "Redeliver". Healthy is 201 the
first time, or 200 `duplicate` if GitHub sends the same delivery id again (not verified). 202 is
healthy too if the team has not started. The log has a line with `"scope":"webhook"` and
`delivery accepted`.

**No real GitHub delivery has ever been received.** The answers above were seen on a local production
build with calls that we signed ourselves, except 500 and "Busy", which only the automated tests cover.
GitHub does not send a failed delivery again by itself (D-030).

### Change the secret

A new `GITHUB_WEBHOOK_SECRET` changes the secret of **every** team at once. One team's secret cannot be
changed alone, so do this also when a single team's secret has leaked. Until an owner has done step 3,
that team's deliveries answer 401.

1. Generate a new value with `openssl rand -hex 32`.
2. Set `GITHUB_WEBHOOK_SECRET` and restart the app. Tell all owners who connected a repository; the app
   does not tell them.
3. Each owner opens the team page, presses "Show webhook secret" and pastes the new secret into the
   webhook on GitHub. The address stays the same.
4. Each owner redelivers what failed in between.

### What the secret does not prove

An owner knows the secret of their own team, so they can put invented activity on **their own** team's
page. Treat repo activity as information, not proof. A team's secret does not work for another team.

## 5. Database

### Create the database and two users

A **migration** is a file of SQL that changes the tables. Use one database user that owns the tables
and runs migrations, and another for the app that can only read and write rows. Then a fault in the
app cannot change or drop tables.

As a database administrator, in `psql`:

```sql
CREATE ROLE shipweekend_owner LOGIN PASSWORD '<owner-password>';
CREATE ROLE shipweekend_app   LOGIN PASSWORD '<app-password>';
CREATE DATABASE shipweekend OWNER shipweekend_owner;
REVOKE ALL ON DATABASE shipweekend FROM PUBLIC;
GRANT CONNECT ON DATABASE shipweekend TO shipweekend_app;
\connect shipweekend
GRANT USAGE ON SCHEMA public TO shipweekend_app;
ALTER DEFAULT PRIVILEGES FOR ROLE shipweekend_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO shipweekend_app;
```

Run this **before** the first migration: the last statement applies only to tables made later. It was
tried on a local PostgreSQL 16, where the app could then read pages, count rate limits and store
webhook events. The full app was not tested with this user, and some hosts do not allow all of
these statements.

Use passwords from `openssl rand -hex 24`: they need no URL encoding. Do not put `dev`,
`development`, `local` or `test` as a word in the database name. The seed (below) refuses names
without one.

### Connection strings and TLS

TLS encrypts the connection to the database. The app and the migration tool read `sslmode`
**differently**, so use two connection strings. Both behaviours were tested with a certificate that
is not trusted.

| Used by | User | End of the URL | Why |
|---|---|---|---|
| The app | `shipweekend_app` | `?sslmode=verify-full` | Encrypted, and the certificate is checked |
| `pnpm db:deploy` | `shipweekend_owner` | `?sslmode=require&sslaccept=strict` | With `verify-full` the migration tool connected even **without** encryption. `require` alone encrypts but accepted the untrusted certificate |

If your host uses its own certificate authority, the app also needs
`&sslrootcert=/path/to/ca.pem` (not verified). Do not use `sslmode=no-verify` across a public
network. `sslaccept` is a Prisma setting; leave it out of the URLs for the backup scripts.

### Use a direct connection, not a pooler

Many hosts offer a second, "pooled" address (PgBouncer and similar). The app sends three time limits
when it connects, and such poolers may refuse unknown settings at that point. **Not verified with
any pooler:** use the direct address, or test the pooled one first.

### Migrate

Run these for every release, **before** the new version gets traffic, from a checkout of that
release:

```bash
pnpm install --frozen-lockfile
pnpm db:generate
read -rs DATABASE_URL          # paste the owner URL, press Enter: it is not shown
export DATABASE_URL
pnpm exec prisma migrate status
pnpm db:deploy
pnpm exec prisma migrate status
unset DATABASE_URL
```

- `pnpm db:generate` (`prisma generate`) makes the database client. The install does it too.
- `pnpm db:deploy` (`prisma migrate deploy`) applies the missing migrations and never asks a question.
- The first `migrate status` lists what is missing and exits with code 1. That is normal.
- The last one must say `Database schema is up to date!` and exit with 0.

Do not use `pnpm install --prod` here: it fails, because the install runs `prisma`, which is a development
dependency (section 6).

**Never run these against production:**

- `pnpm db:migrate` (`prisma migrate dev`) and `prisma migrate reset`: development tools that can
  offer to delete all data.
- `pnpm db:seed`: writes invented users and ideas. It refuses when `NODE_ENV` is `production`, or when
  the database name has none of the words dev, development, local or test.

**Take a backup before every migration**: [BACKUP.md](BACKUP.md). Do one restore drill before
go-live. Nothing in this repository schedules backups.

### When a migration fails

`pnpm db:deploy` stops with `P3018` and the reason. Every later run stops with `P3009` until you
resolve it. Keep the old version running and do not start the new one.

**The failed file can be half applied.** In our test, a table created before the failing statement
stayed. So:

1. Read the error and the migration's SQL in `prisma/migrations/<name>/migration.sql`.
2. Compare with the database and find out which statements took effect.
3. Either undo those by hand and mark the migration as not applied:

   ```bash
   pnpm exec prisma migrate resolve --rolled-back "<name>"
   ```

   or carry out the rest by hand and mark it as done:

   ```bash
   pnpm exec prisma migrate resolve --applied "<name>"
   ```
4. Run `pnpm db:deploy` again.

If you are not sure, restore the backup into a new database instead.

### Time limits and number of connections

The app limits its own database work ([`src/config/database.ts`](../src/config/database.ts)). The
migration tool does not use these limits.

| What | Limit |
|---|---|
| Waiting for a lock | 5 s |
| One statement | 12 s |
| No answer from the server | 14 s |
| Transaction left idle | 20 s |
| Waiting for a connection | 12 s |

Each app process opens up to **10** connections. That is the default of the `pg` library; the app sets
no number of its own. While a new version replaces the old one, both run:

```
connections = 10 × processes × 2 (during a release) + a few for migrations, backups and you
```

Two processes need about 40 plus a few. PostgreSQL's default maximum is 100; see yours with
`SHOW max_connections;`.

## 6. Build and start

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm start          # port 3000 on all addresses; change with: pnpm start -H 127.0.0.1 -p <port>
```

- `pnpm build` needs `DATABASE_URL` to be **set**. The database need not be reachable, and the
  value is not stored in the build. If it is not reachable, the build prints some `could not load`
  error lines and still succeeds, so a placeholder like
  `postgresql://build:build@127.0.0.1:1/build` is enough.
- Expect a list of routes at the end and exit code 0. `pnpm start` prints `Ready`, also when the start-up
  check then refuses (section 2). Only `/health` shows that the app works.
- Build once and run the same result on every server.
- Migrate between building and starting.

**Which build.** The kind of build is fixed while building and compiled in as `APP_BUILD_KIND` (D-032). No
variable can change it afterwards.

| Command | Folder | Deploy it? |
|---|---|---|
| `pnpm build` | `.next` | **Yes, only this one.** It has no test sign-in and no fake GitHub, whatever `NODE_ENV`, `ENABLE_TEST_LOGIN` and `GITHUB_API_MODE` say |
| `pnpm build:e2e` | `.next-e2e` | **Never.** It is for browser tests and has a test sign-in: anybody can sign in as anybody. Every page of it says "Test build with a test sign-in. Do not deploy." |

As a second line of defence, the e2e build refuses to build or start unless the database is a local test
database and `AUTH_URL` is local. Do not copy `.next-e2e` to a server.

**Before you deploy: `pnpm check:prod-guards`.** It makes a normal build with every test variable switched on,
starts it, and tries to use the test sign-in and the fake GitHub. CI runs it for every push, so a green CI run
is enough. To run it by hand, use a development machine with `TEST_DATABASE_URL` set, **not the server**: it
creates a test database and replaces the `.next` folder.

| Line | Meaning |
|---|---|
| `PASS` | This check went as it must |
| `FAIL` | A test feature is reachable, or a safeguard did not work. **Do not deploy.** The command ends with exit code 1 |
| `SKIP` | This check could not run. Without `.next-e2e` nothing shows that the probes themselves work: run `pnpm build:e2e` first. The other reason is a machine without a network address |

Afterwards run `pnpm build` again for the build you deploy.

**Packages on the server.** Building needs the development dependencies, so install with
`pnpm install --frozen-lockfile`; it installs them even when `NODE_ENV` is `production`.
`pnpm install --prod` fails with `prisma: command not found`. To keep build tools off the server, build
elsewhere and copy the checkout with its `.next` folder. Then, on the server:

```bash
pnpm install --prod --frozen-lockfile --ignore-scripts
pnpm start
```

This worked on the Mac where the build was made. Building on one operating system and running on another is
not verified. Migrations need the full install.

**Stopping.** Send `SIGTERM` and wait. The process refuses new requests at once and ends when open
ones are finished. With a team page open that took until the stream ended, 50 seconds after it
began. Give it 60 seconds before the host kills it. If it is killed earlier, pages reconnect by
themselves, but emails or gate checks still running are lost.

## 7. Behind a proxy

### HTTPS and the host name

- The proxy ends HTTPS and passes plain HTTP to the app. Redirect `http://` to `https://` there; the
  app does not do it, and it sends no `Strict-Transport-Security` header.
- Set `AUTH_URL` to the public address. It decides the OAuth callback whatever the `Host` header says.
- **Pass on the public host name** in `Host` or `X-Forwarded-Host`. Next.js compares it with the
  browser's `Origin` header for every form. When they differ, the form answers 500 and the log says
  `Invalid Server Actions request`. Sign-in is such a form.
- Set `X-Forwarded-Proto: https`.

### TRUSTED_PROXY_HOPS

Some limits count per client address. The app finds that address in the `X-Forwarded-For` header, to
which each proxy adds the address it saw. `TRUSTED_PROXY_HOPS` says how many entries at the end of
that list were written by **your** proxies.

| Setup | Value |
|---|---|
| One reverse proxy, or a host's own router | `1` |
| A CDN in front of a reverse proxy, both adding an address | `2` |

- **Too low:** the app sees the inner proxy's address. All visitors share one limit and can lock
  each other out of signing in.
- **Too high:** visitors can write any address and avoid the limits.
- A proxy that **replaces** the header instead of adding to it counts as the only one, whatever is
  in front of it.
- **The app must not be reachable around its proxy.** Otherwise anybody can write the header. Close
  the app's port to the outside, or start it with `-H 127.0.0.1` when the proxy is on the same
  machine.

**Check the number.** Every call to a webhook address is counted per client address, also when it is
refused. The team id `test` below does not need to exist. From two different networks run:

```bash
curl -s -o /dev/null -w "%{http_code}\n" -X POST https://<your-domain>/api/webhooks/github/test
```

(401, or 503 without `GITHUB_WEBHOOK_SECRET`.) Within a minute, in the database:

```sql
SELECT key, count FROM "RateLimit" WHERE key LIKE 'webhook:%';
```

Two networks must give **two** rows. One row means the number is too low. Then send a false address
from one of the networks:

```bash
curl -s -o /dev/null -X POST -H "X-Forwarded-For: 203.0.113.55" https://<your-domain>/api/webhooks/github/test
```

An existing row must go up. A **new** row means the number is too high, or the proxy does not add the
address. (Addresses are stored as keyed hashes, so you cannot read them.) This was tried with a small
local stand-in for a proxy, not with a real one.

### Settings for the live team page

- No buffering for `/api/teams/*/live`. The app sends `X-Accel-Buffering: no`, which nginx obeys;
  other proxies need their own setting.
- An idle or response time limit above 50 seconds. The app sends a line at least every 25 seconds.
- If either is not possible, the page falls back to asking every 10 seconds.
- The keep-alive time of the app should be longer than the proxy's, or some requests can fail (advice
  from the Next.js documentation). For a proxy that keeps connections for 60 seconds:
  `pnpm start --keepAliveTimeout 70000`.

### Several processes or servers

Not tested. What the code says:

- Limits counted in memory apply per process: 4 open streams per user, 20 per address of signed-out
  visitors, the live-page limits and the limit on wrong unsubscribe links. With three processes the
  real limit is up to three times as high.
- The limits in PostgreSQL are shared: sign-in, ideas, join requests, gate checks, updates, tasks,
  showing a webhook secret, and the webhook itself. They use each server's clock, so keep the clocks in sync (NTP).
- No sticky sessions are needed: the session is in the cookie.

All limits: README, "Rate limits". A flood of requests must be stopped at the proxy or CDN.

## 8. Health and logs

### Health addresses

| Address | Checks | Answers | Use it for |
|---|---|---|---|
| `/health` | The database, within 2 seconds | 200 or 503 | **Readiness**: should this server get traffic? Load balancers and uptime monitors |
| `/health/live` | Only that the process answers | 200 | **Liveness**: should the host restart it? |

```bash
curl -i https://<your-domain>/health
# 200 {"status":"ok","checks":{"database":"ok"},"timestamp":"…"}
# 503 {"status":"unavailable","checks":{"database":"fail"},"timestamp":"…"}
```

Do not use `/health` to decide about restarts: when the database is down, the host would restart every
healthy server. Both are public and have no rate limit.

**After a refused start (section 2) both answer 500** with the text `Internal Server Error`, not JSON. So a
release with missing settings gets no traffic if your host waits for `/health` to answer 200. The restart
check fails as well, and the host may restart the app again and again. Restarting does not help: read the
log and correct the variables. Neither address notices a wrong GitHub client ID or secret.

### Logs

The app writes one JSON object per line to standard output and standard error:

```json
{"time":"…","level":"warn","scope":"webhook","message":"delivery refused","fields":{"reason":"missing or invalid signature"}}
```

`LOG_LEVEL` sets the least severe level. Passwords, tokens, cookies, signatures, request bodies,
email addresses, database URLs and the values of the secret variables are removed first. The
removal works by names and patterns, so it cannot recognise every possible secret.

**Next.js also prints uncaught errors itself**, as plain text starting with `⨯` and **without** that
removal. In rare cases, such an error can quote user data. So limit who can read the logs and how
long you keep them. Your log system must also accept lines that are not JSON.

| Alert on | What it means |
|---|---|
| 503 from `/health`, or `"scope":"health"` | The database does not answer |
| `"scope":"rate-limit"`, `refusing calls` | A limit was reached. If the rule is `sign-in-start` on a quiet day, check `TRUSTED_PROXY_HOPS` first. At most one line per rule per minute; `skipped` counts the rest |
| `"scope":"rate-limit"`, `check failed` | The limiter could not use the database. Sign-in and the webhook then stay open without a limit; posting, joining and showing a webhook secret are refused |
| `Failed to prepare server` (plain text, from Next.js) | The start was refused; the line names the variables |
| `"scope":"auth"`, level `error` | Sign-in fails. Check the OAuth app and its callback URL first |
| `"scope":"server"`, `uncaught request error` | A fault in the app |
| `"scope":"webhook"`, many `delivery refused` | A wrong secret, owners who have not copied a new one, or somebody trying |

## 9. Email

**No email can be sent yet.** The app has texts and settings for three join-request emails, but no
connection to a real email provider (D-033). In production it sends nothing, whatever
`EMAIL_PROVIDER` says. It logs one warning per process, `emails are skipped`, and the settings page
says "Email notifications are not available yet." The notifications inside the app work.

The `console` sender is for development. It prints emails to the log and refuses to run in production.

Before emails can go out, a developer must:

1. Write a sender for the provider in `src/server/email/`, with its own time limit, an error when the
   provider refuses, and the `List-Unsubscribe` headers passed on.
2. Add its name to `createEmailSender()` in
   [`src/server/email/sender.ts`](../src/server/email/sender.ts), where the steps are described.
3. Document its variables (API key, From address) here and in `.env.example`.
4. Set up the sending domain at the provider (SPF, DKIM and so on), and test with a real mailbox.

### What changing AUTH_SECRET breaks

- Everybody is signed out.
- Sign-ins that are under way fail and must be started again.
- Unsubscribe links in emails already sent stop working.
- Limits per client address start again from zero.

No data is lost. There is no way to accept the old and the new secret together. Without a new value
you cannot stop a stolen session: sessions last 30 days after the last visit and cannot be ended one
by one.

## 10. Security notes

- **Never expose `next dev` (`pnpm dev`) to the internet.** With the test sign-in on, anybody can sign
  in as any user.
- **Never deploy an e2e build** (`.next-e2e`, section 6).
- Keep secrets only in the host's secret store. Every environment has its own values.
- Change any secret that was ever pasted into a chat, shown on a shared screen or committed.
  Deleting it is not enough.
- **The repository is public.** Never commit `.env`, a database dump or a log. `.env.example` holds
  placeholders only.
- Database dumps contain GitHub tokens and email addresses. See [BACKUP.md](BACKUP.md).
- Do not let the app's port or the database's port be reached from the internet.

## 11. Go-live checklist

In this order. Do not go on when a result differs.

**Prepare**

- [ ] CI is green for the commit you deploy: `gh run list --branch main --limit 1` shows `success`. That includes
      `pnpm check:prod-guards`; if you ran it by hand, no line says `FAIL` (section 6).
- [ ] The development OAuth app's client secret was regenerated (section 3): GitHub lists only the new one.
- [ ] The production OAuth app exists, with the callback URL `https://<your-domain>/api/auth/callback/github`.
- [ ] The database and its two users exist (section 5).
- [ ] The variables of section 2 are set, with values made for production only.
- [ ] None of the variables that must not be set is there. In the app's environment this prints nothing:

  ```bash
  env | cut -d= -f1 | grep -E '^(ENABLE_TEST_LOGIN|GITHUB_API_MODE|AUTH_TRUST_HOST|NEXTAUTH_|TEST_DATABASE_URL|E2E_)'
  ```
- [ ] `NODE_ENV` is unset or `production`: `echo "$NODE_ENV"`.

**Database**

- [ ] A backup was taken, unless the database is still empty: the script prints `backup written`.
- [ ] `pnpm db:deploy` ends with `All migrations have been successfully applied.`
- [ ] `pnpm exec prisma migrate status` says `Database schema is up to date!`
- [ ] A restore drill on this host worked ([BACKUP.md](BACKUP.md), "Restore drill").
- [ ] Backups run on a schedule, and somebody is told when one is missing.

**Start**

- [ ] `pnpm build` ends with exit code 0.
- [ ] The log after `pnpm start` has no `Failed to prepare server`. `Ready` alone proves nothing.
- [ ] `curl -i https://<your-domain>/health` answers 200 with `"database":"ok"`.
- [ ] `curl -i https://<your-domain>/health/live` answers 200.
- [ ] `curl -sI http://<your-domain>/` redirects to `https://`.
- [ ] The app's own port does not answer from outside: `curl -m 5 http://<server-address>:3000/health/live` fails.

**Sign-in**

- [ ] `curl -s https://<your-domain>/api/auth/providers` lists **only** `github`, with the `callbackUrl`
      `https://<your-domain>/api/auth/callback/github`.
- [ ] `/signin` shows "Continue with GitHub" and no "Test sign-in".
- [ ] No page shows the banner "Test build with a test sign-in. Do not deploy."
- [ ] `curl -s -o /dev/null -w "%{http_code}\n" https://<your-domain>/dev/gate-preview` prints 404.
- [ ] **Sign in with a real GitHub account**, following the five steps in section 3: Secure session cookie, real
      gate numbers, profile shown. This has never been done before.
- [ ] Sign out and in again: it works.

**Behind the proxy**

- [ ] The `TRUSTED_PROXY_HOPS` check in section 7 gives two rows, and no new row for the false address.
- [ ] A started team's page, open in two browsers, shows a new task in the other one within some seconds, and the
      status line says "Live". "Checking for updates every 10 seconds" means the proxy holds the stream back.

**Webhook** (if used)

- [ ] `GITHUB_WEBHOOK_SECRET` is fresh output of `openssl rand -hex 32` that was never given to anybody.
- [ ] As the owner of a started team, the payload URL on the team page starts with `https://<your-domain>/`
      and ends with the team id.
- [ ] "Show webhook secret" shows 64 characters. This is **not** the value of `GITHUB_WEBHOOK_SECRET`.
- [ ] The webhook is added on GitHub with that address and secret, and GitHub's ping shows 201. This has
      never been done before.
- [ ] A push appears under "Repo activity".

**Operate**

- [ ] Log lines arrive in your log system, and the alerts of section 8 exist.
- [ ] An uptime monitor watches `/health`; the host's restart check uses `/health/live`.
- [ ] The previous build is kept, and you know how to start it (section 12).

## 12. Rollback

**The app.** Start the previous build again with the same variables, then check `/health` and sign-in.
Keep at least one earlier build for this. Pages that are open during the change may need a reload.

**The database.** Migrations only go forward: no migration in this repository has an undo file. Usually
leave the database as it is and run the older app on it.

- The six migrations up to `20261224010000_rate_limit` only add tables, columns and one enum value.
  No older version was run on the newer tables (not verified).
- One case to know: `20261223021307_idea_rescheduled` adds a new kind of notification. A version from
  before it may fail to read such rows once they exist (not verified).
- `migrate deploy` from an older checkout does not undo anything.
- For later migrations, read the SQL before the release. If it drops or renames something, the older app
  will not work afterwards. Plan that as two releases: first stop using it, then remove it.

**Restore a backup only when data is damaged.** Everything written after the backup is lost. Restore into a
new database and switch `DATABASE_URL` ([BACKUP.md](BACKUP.md), "Restore").

## 13. Not verified and known limits

**Never done:**

- A deployment of any kind, on any host.
- A real GitHub sign-in or a gate check with real numbers (B-001).
- A real GitHub webhook delivery.
- A real email.
- Running behind a real proxy, CDN or HTTPS.
- A database connection through a pooler, or to a hosted database.
- More than one app process at the same time.
- Backups of real data. They were only drilled on seed data on one Mac.
- Any load test.

**Known limits:**

- The start-up check sees missing and malformed settings only. A wrong GitHub client ID or secret, or a wrong
  address in `AUTH_URL`, shows only when somebody signs in.
- In our tests a process with an open team page stopped after about 50 seconds. One earlier run took 87 seconds
  and the reason was not found. If your host allows it, let it wait 90 seconds.
- The webhook secret of one team cannot be changed alone, and an owner can invent activity on their own
  team's page (section 4).
- Sessions cannot be ended one by one.
- Search and public pages have no rate limit ([notes/22-rate-limiting.md](notes/22-rate-limiting.md)).
- Emails and gate checks that run when a process is killed are lost.
- When a GitHub profile shows no email, the app stores the account's primary address without checking
  that GitHub verified it (D-033).
