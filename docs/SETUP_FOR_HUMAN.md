# ShipWeekend — what the owner must do by hand

Everything below needs a person: a GitHub login, a browser, or a decision about a real
deployment. Nothing here can be done by the automated build. Do them in order; each item
says why it matters, the exact steps, and how to tell it worked.

Never paste the contents of `.env` into a chat, an issue or a commit. `.env.example` must
keep placeholders only.

---

## 1. Regenerate the GitHub OAuth client secret and update `.env`

**Why.** On 2026-12-22 the real client ID and client secret were printed in a Claude Code
session's output while `.env.example` was being checked (see the note at the top of
`docs/PROGRESS.md`). They were never committed or sent anywhere else, but they sit in a
local transcript file under `~/.claude/projects/`. Treat the secret as exposed.

**Steps.**
1. Open https://github.com/settings/developers → "OAuth Apps" → the ShipWeekend app.
2. Click "Generate a new client secret". Copy it (GitHub shows it once).
3. Delete the old secret on the same page (the "Delete" button next to it).
4. Open `.env` in an editor (not with `cat`) and replace the value of `AUTH_GITHUB_SECRET`.
   `AUTH_GITHUB_ID` does not change.
5. Restart `pnpm dev` if it is running.
6. Optional: delete the old transcript files under `~/.claude/projects/` that contain the
   session from 2026-12-22 ~03:10.

**How to tell it worked.** The app page lists only the new secret (created today), and
step 3 below (a real sign-in) succeeds. With the old secret, GitHub's callback would fail
with an "incorrect client credentials" error.

## 2. Confirm the OAuth app's URLs

**Why.** GitHub only redirects back to the exact callback URL registered on the app. A
mismatch shows a "redirect_uri is not associated with this application" page.

**Steps.** On the same OAuth app page check:
- Homepage URL: `http://localhost:3000`
- Authorization callback URL: `http://localhost:3000/api/auth/callback/github`
- `.env` has `AUTH_URL="http://localhost:3000"`.

**How to tell it worked.** Step 3 reaches GitHub's "Authorize" screen and comes back to
`http://localhost:3000` instead of a GitHub error page.

## 3. Do one real GitHub sign-in and check the gate numbers (B-001)

**Why.** Every automated test uses the test sign-in and a mocked GitHub. The real flow
(redirect to GitHub, callback, token stored in `Account.access_token`, live gate check with
your token) has never run. This is `docs/BLOCKED.md` B-001.

**Steps.**
1. In `.env` set `GITHUB_API_MODE="live"` (or remove the line). Leave
   `ENABLE_TEST_LOGIN="true"` if you still want the test form; it does not interfere.
2. `pnpm dev`, open http://localhost:3000/signin, click "Continue with GitHub".
3. On GitHub, check the requested permissions: it should ask only for read access to your
   profile data and email addresses (`read:user user:email`). Authorize.
4. You land on onboarding or the home page. Open http://localhost:3000/settings/profile.
5. Read the GitHub gate panel: account age, merged pull requests, contributions
   in the last 12 months, each against its threshold (365 days / 20 / 200).
6. Compare with GitHub: your account creation date (`https://api.github.com/users/<login>`
   → `created_at`), merged PRs (search `is:pr is:merged author:<login>` on github.com), and
   the contribution count on your profile page ("N contributions in the last year").
7. After 60 seconds click "Re-check" (or "Retry") once.

**How to tell it worked.**
- The panel shows real numbers (not 42 merged PRs / 900 contributions, which are the mock
  values) and "Verified developer." or, per check, "Met" or the gap.
- Account age and the contribution count match GitHub. Merged PRs may be lower than what
  you see on github.com if some were in private repositories (expected, see item 7).
- If the panel says "We could not reach GitHub to check your account.", the reason is stored in
  `User.gateError`; look at the server log line starting `[gate] GitHub check failed`.
  Then report what it says (it never contains the token).
- When it works, move B-001 to resolved in `docs/BLOCKED.md`.

## 4. Generate a strong `AUTH_SECRET`

**Why.** `AUTH_SECRET` signs and encrypts the session cookie. Anyone who knows it can forge
a session for any user. The value in `.env` was made during setup; production must have its
own, never reused.

**Steps.**
```bash
openssl rand -base64 32
```
Put the output in `.env` as `AUTH_SECRET="…"` for local use, and generate a different one
for each deployed environment. Changing it signs everyone out (old cookies stop working).

**How to tell it worked.** After a restart you are signed out once, sign in again, and the
session survives a page reload.

## 5. Settings for a real (production) deployment

**Why.** Two development conveniences must be off in production: the username-only test
sign-in (anyone could sign in as anyone) and the mock GitHub client (everyone would pass
the gate). A build made with `pnpm build` has both off whatever the environment says
(D-032), but do not set them anyway.

**Never expose `next dev` to the internet.** With `ENABLE_TEST_LOGIN="true"`, anyone who can
reach it can sign in as any user, without a password.

**Steps.** In the hosting provider's environment settings:
- `NODE_ENV=production` (`next build` and `next start` set it by default; do not override
  it with `development`).
- Build with `pnpm build` and start with `pnpm start`. Never deploy `pnpm build:e2e`.
- `ENABLE_TEST_LOGIN` and `E2E_BUILD`: **not set at all**.
- `GITHUB_API_MODE`: not set, or `live`. Never `mock`.
- `DATABASE_URL`: the production PostgreSQL 16 database. Run `pnpm db:deploy` against it
  once per release. Never run `pnpm db:seed` there (it refuses unless the database name
  contains dev/development/local/test, but do not test that).
- `AUTH_SECRET`: a fresh value from item 4.
- `AUTH_URL`: the public `https://` URL of the site.
- `AUTH_GITHUB_ID` / `AUTH_GITHUB_SECRET`: a **separate** GitHub OAuth app whose callback is
  `https://<your-domain>/api/auth/callback/github`.
- `AUTH_TRUST_HOST`: not set. It has no effect while `AUTH_URL` is set (`docs/DEPLOY.md`).
- `TEST_DATABASE_URL` is not needed in production.

If a required one of these is missing or malformed, the app refuses to start: the log line
`Failed to prepare server` names it, and every address answers 500 (D-035). Full guide: `docs/DEPLOY.md`.

**How to tell it worked.**
- `/health` answers 200.
- `/signin` shows only "Continue with GitHub", no "Test sign-in" form.
- `/dev/gate-preview` returns the not-found page.
- After a GitHub sign-in, `/settings/profile` shows your real numbers (not 42 / 900).

## 6. First push: what CI will do

**Done.** The repository is on GitHub and `.github/workflows/ci.yml` runs on every push. The
steps below are kept as a record of the first push; there is nothing left to do here.

**What it needs.** No repository secrets. Every value in the workflow is a placeholder
(`ci-placeholder-…`); CI never talks to GitHub OAuth and uses `GITHUB_API_MODE=mock`. It
starts a `postgres:16` service container (user/password `postgres`, database
`shipweekend_dev`); the Vitest and Playwright setups create their own test databases on it.

**What it runs**, on every push and pull request: `pnpm install --frozen-lockfile` →
`pnpm db:generate` + `pnpm db:deploy` → `pnpm lint` → `pnpm typecheck` → `pnpm test` →
`pnpm build` → `playwright install --with-deps chromium` → `pnpm test:e2e` (2 workers,
1 retry). On failure the Playwright HTML report is uploaded as an artifact for 7 days.
The job has a 30-minute timeout.

**Steps.**
1. Create the GitHub repository (private is fine) and push `main`.
2. Open the "Actions" tab and watch the "CI" workflow.
3. If GitHub asks you to enable Actions for the repository, enable them.

**What could go wrong on the first run** (written before it ran):
- `pnpm/action-setup@v4` reads the pnpm version from `packageManager` (`pnpm@12.23.0`).
  If that version cannot be installed there, pin `version:` in the workflow step.
- `tests/integration/teams-start-lock.test.ts` has been flaky locally (it reads
  `pg_stat_activity` and sometimes sees the previous statement). A fix is in progress on
  another branch; until it lands, a red `pnpm test` with exactly that test is not a
  product bug.
- Playwright timing on a 2-core runner is unknown. The retry absorbs one timeout per test.

**How to tell it worked.** A green check on the commit, with every step green in the run
log. Then tick "CI has run" in `docs/PROGRESS.md`.

## 7. Things never verified against the real GitHub API

**Why.** The gate client was written from GitHub's documentation and tested with a fake
`fetch` only (`docs/notes/03-gate.md`). These behaviours are assumptions until someone sees
them with a real token. Item 3 covers the first two; the rest show up only under special
conditions.

| Assumption | How to check |
|---|---|
| Contributions include private repositories with the `read:user` scope. | Compare the panel's number with the "contributions in the last year" on your profile while logged in, if you have private contributions. |
| Merged PRs in private repositories are **not** counted (search only sees what the token can read; `read:user` does not open private repos). | If you have merged PRs in private repos, the panel's number should be lower than the logged-in search on github.com. That is expected, not a bug. |
| The two GraphQL queries (`viewer { login createdAt contributionsCollection … }`, then `search(query: "is:pr is:merged author:<login>", type: ISSUE) { issueCount }`) are accepted as written. | Item 3 succeeding proves it. |
| Primary rate limit: HTTP 200 with an error and `x-ratelimit-remaining: 0`; secondary limit: 200 or 403, maybe `retry-after`; error type `RATE_LIMITED`. The client also treats 429 as a rate limit. | Hard to provoke by hand. If it ever happens, the panel shows the retry state and the server log says "rate limit"; note the actual status and headers. |
| `createdAt` arrives as an ISO date-time with offset, and `issueCount` / `totalContributions` as non-negative integers (the client validates both with Zod and stores ERROR otherwise). | Item 3 succeeding proves it. |
| A revoked token gives a non-2xx or GraphQL error, which becomes ERROR (never FAILED). | Revoke the app at https://github.com/settings/applications, wait 60 s, click "Re-check": the panel should show the retry state, not a failure. Sign in again to restore. |

## 8. Turn on repo activity: the GitHub webhook secret (F-16)

**Why.** The team page's "Repo activity" list is filled by GitHub webhook deliveries to
`/api/webhooks/github/<team id>`. Every delivery is checked against that team's own secret,
which the app derives from `GITHUB_WEBHOOK_SECRET` (D-034). Without that variable the route
answers 503 and team owners see "Webhook secret is not configured on this server". It has never been tried with a real GitHub
delivery: every test uses mocked, signed payloads.

**Steps.**
1. Generate a secret:
   ```bash
   openssl rand -hex 32
   ```
2. Open `.env` in an editor (not with `cat`) and add `GITHUB_WEBHOOK_SECRET="<that value>"`.
   For a deployment, set it in the hosting provider's environment settings instead, with
   its own value. Restart the app. Keep this value to yourself: every team's secret can be
   calculated from it. If you ever gave an older value to an owner, generate a new one.
3. The app must be reachable from the internet: GitHub cannot deliver to `localhost`. To
   try it locally you need a tunnel (for example `cloudflared tunnel --url
   http://localhost:3000` or `ngrok http 3000`) and `AUTH_URL` set to the tunnel's https
   URL, so the payload URL shown to owners is right.
4. As (or together with) a team owner, on the team page's Links card save the repository
   link, then use the "Connect repo activity" block: it shows the team's payload URL, and
   "Show webhook secret" shows the team's secret (to the owner only).
5. On GitHub: the repository → Settings → Webhooks → Add webhook:
   - Payload URL: `https://<your-domain>/api/webhooks/github/<team id>` (copy it from the block)
   - Content type: `application/json`
   - Secret: the team's secret from the block, **not** the value from step 1 (that one gets 401)
   - "Let me select individual events" → tick **Pushes** and **Pull requests** (untick the rest)
   - Active → Add webhook.

**How to tell it worked.** GitHub sends a `ping` at once: in the webhook's "Recent
Deliveries" tab it shows a 201 response, and the team page shows "<login> connected the
repository webhook" under Repo activity. A push then shows "<login> pushed N commits to
<branch>: “…”". A 401 means the secret or the team id in
the URL is wrong; 202 means the repository link on the team
page does not match the repository, or the team has not started yet (forming teams get no
activity); 503 means the server has no secret. When it works, record it in
`docs/PROGRESS.md` (it is the first real delivery).

**Changing the secret.** A new `GITHUB_WEBHOOK_SECRET` changes the secret of every team at once.
Each owner must open the team page, show the new secret and paste it into the webhook on GitHub;
until then their deliveries get 401. The secret of one team cannot be changed alone. Two teams with
the same repository each add their own webhook.
