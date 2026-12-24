# Feature 3 — GitHub experience gate

A user may post an idea or ask to join a team only if their GitHub account is at least
365 days old, has at least 20 merged pull requests they authored, and has at least 200
contributions in the last 12 months. Thresholds, the 24-hour cache and the 60-second
re-check cooldown all live in `src/config/gate.ts`.

## 1. What we ask GitHub, and what it can see

The docs pages below were read on 2026-12-22 (fetched as web pages). **Nothing was run
against the real GitHub API**: no real token was available, so every live behaviour
below comes from the documentation and is tested with a fake `fetch` only.

| What | How | Docs |
|---|---|---|
| Endpoint | `POST https://api.github.com/graphql`, header `Authorization: bearer <token>` | [Forming calls with GraphQL](https://docs.github.com/en/graphql/guides/forming-calls-with-graphql) |
| Login, account age | `viewer { login createdAt }` — "Identifies the date and time when the object was created." | [GraphQL users reference](https://docs.github.com/en/graphql/reference/users) |
| Contributions, last 12 months | `viewer { contributionsCollection { contributionCalendar { totalContributions } } }`. Without `from`/`to` the collection covers the last year up to now. | same page |
| Merged PRs | `search(query: "is:pr is:merged author:<login>", type: ISSUE) { issueCount }` — `author:` "finds issues and pull requests created by a certain user"; `is:merged` matches merged PRs. | [Searching issues and pull requests](https://docs.github.com/en/search-github/searching-on-github/searching-issues-and-pull-requests) |
| Scopes | `read:user` ("read a user's profile data") and `user:email`. No `repo`. | [Scopes for OAuth apps](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps) |
| Rate limits | Primary limit: GraphQL still answers **HTTP 200** with an error message and `x-ratelimit-remaining: 0` (reset time in `x-ratelimit-reset`). Secondary limit: **200 or 403** with an error message, maybe a `retry-after` header. | [GraphQL rate limits](https://docs.github.com/en/graphql/overview/rate-limits-and-query-limits-for-the-graphql-api) |

What each number can and cannot see:

- **Contributions**: the users reference says "Contributions in private and internal
  repositories are only included with the optional `read:user` scope". We ask for
  `read:user`, so private contributions should count. `restrictedContributionsCount`
  is non-zero only when the user turned on "private contribution counts" on their
  profile. Not verified live.
- **Merged PRs**: search only returns results from repositories the token can read.
  `read:user` does not give access to private repositories (that needs `repo`, which
  "grants full access to public and private repositories including read and write
  access to code" — far too much to ask for). So **merged PRs in private repos are
  most likely not counted**. The docs do not say this in one sentence; it follows from
  the scope list. Not verified live.
- **Account age**: `createdAt` is public and always visible.
- **Branches** are not counted anywhere, as asked.

Deviation from the plan: the plan sketched one GraphQL request. Search needs the login
first, so the client sends **two** small requests (viewer, then search) sharing one
10-second timeout. The login is validated with the GitHub login pattern and passed as a
GraphQL variable, so it cannot add extra search qualifiers.

Not found in the docs: an error `type` of `RATE_LIMITED`. The client still treats it
(and any error message containing "rate limit") as a rate limit, and also handles HTTP
429 defensively, which the GraphQL page does not mention.

## 2. Three main design decisions

1. **An error is its own state (ERROR), not a failure.** A timeout, non-2xx, GraphQL
   error, rate limit, missing token or malformed body stores `gateStatus = ERROR` and
   `gateError`, keeps the previously stored numbers, and the guard answers
   `GATE_ERROR`. *Rejected:* keeping the old PASSED on error (an expired token could then
   let a user through forever) and turning errors into FAILED (punishes users for
   GitHub outages).
2. **The panel reads the database only; GitHub is called on sign-in, on "re-check" and
   from the guard.** Rendering a page never waits for GitHub. *Rejected:* checking on
   every page render (slow, burns the user's rate limit, and a GitHub outage would slow
   every settings page).
3. **The cooldown uses `gateCheckedAt`, which is written on success and on ERROR.** No
   schema change was needed and failed attempts also count. *Rejected:* a separate
   "last attempt" column (schema change, not allowed in parallel work) and an in-memory
   limiter (lost on restart, wrong with several server instances). Side effect: right
   after sign-in (which runs a check) the button says "wait N seconds" for up to a minute.

Smaller choices: account age counts UTC calendar days (an account created 23:30 UTC on
7 Jan 2025 is 365 days old on 7 Jan 2026, any time of day); the sign-in check runs with
`after()` so it never delays or breaks sign-in.

## 3. Request path for "Re-check"

1. Browser: `RecheckButton` (client component) submits a form bound to the
   `recheckGate` server action through `useActionState`. The button shows "Checking
   GitHub…" while pending.
2. Next.js POSTs to the server action. `recheckGate` calls `requireUser()` (session from
   the Auth.js JWT cookie, confirmed in the database). There is no user id in the input.
3. `recheckGateForUser(userId, getDeps())` reads `gateCheckedAt`; inside 60 s it returns
   `RATE_LIMITED` with the seconds left and **does not** call GitHub.
4. Otherwise `checkGate(userId, deps, { force: true })` → `deps.github.fetchStats` →
   live client loads `Account.access_token` (provider `github`) → two GraphQL POSTs to
   `api.github.com` with a 10 s abort timer → Zod validates the body.
5. `evaluateGate(stats, now, GATE_THRESHOLDS)` → PASSED/FAILED with per-check gaps.
   The user row gets the numbers, status, `gateCheckedAt` and `gateError = null`
   (or ERROR + reason on failure, numbers untouched).
6. The action calls `revalidatePath("/", "layout")` and returns a short message. Next
   sends the new server-rendered panel and the action state in the same response; the
   message is announced through `role="status"`.

## 4. Where the permission checks live, and how someone might try to bypass the gate

- `requireEligibleDeveloper(userId, deps)` in `src/server/gate/require.ts` is the only
  gate. Future `createIdea` / `requestToJoin` services must call it with the **session**
  user id. Only a fresh PASSED or a successful re-check returning PASSED lets them
  through; UNCHECKED, stale, ERROR and unknown users never pass.
- `recheckGate` works only on `requireUser()`'s id; the cooldown is enforced on the
  server, not by disabling the button.
- Bypass attempts and why they fail:
  - *Post a crafted server-action request with another user's id* — no id is accepted.
  - *Hide the panel / call the action directly* — the check is in the service, not the UI.
  - *Spam "re-check" to hit GitHub hard* — server-side cooldown from the stored time.
  - *Make GitHub fail so the old PASSED stays* — an error becomes ERROR, which blocks.
  - *Choose a GitHub login like `x is:private`* — rejected by the login pattern in the
    Zod schema; the query also goes in a variable.
  - *Use mock mode in production* — `githubApiMode()` returns `live` in
    every normal production build (D-032); `/dev/gate-preview` 404s unless test sign-in is enabled.
  - *Inflate numbers* — the numbers come from GitHub with the user's own token; a user
    could still farm trivial merged PRs in their own repos. That is a policy limit of the
    rule, not something this code can detect.
- The token is read only on the server, never logged, never sent to the client and
  redacted from any error text that might echo it.

## 5. Mock mode (`GITHUB_API_MODE=mock`, never in production)

`src/server/github/mock-client.ts` returns: an error for usernames starting with
`gh-error` (to show the retry state); the user's stored gate numbers when present (so a
test user created as "passes"/"fails" keeps that outcome on re-check); otherwise passing
numbers (3 years, 42 merged PRs, 900 contributions).

## 6. Likely interview questions

1. **Why does a GitHub error not fail the user?** Because an outage, a rate limit or an
   expired token says nothing about their experience. ERROR blocks gated actions (so it
   is safe) but is shown as "try again, this does not count against you", and the next
   gated action retries automatically.
2. **Why cache for 24 hours, and how is the cache tested?** The numbers change slowly and
   each check costs rate-limit points. `checkGate` reuses a PASSED/FAILED younger than
   `cacheHours`. Tests inject a fixed clock and a fake GitHub client that records calls:
   at 24 h − 1 s it is not called, at 24 h it is called once.
3. **How do you make sure the token never leaks?** It is loaded inside the live client
   only, sent only in the Authorization header, never logged, and every failure reason
   passes through a redaction step. A test makes GitHub echo the token in an error
   message and asserts it is replaced with `[redacted]`.
4. **What does `read:user` let you see?** Profile data and the contribution calendar,
   including private contributions. It does not open private repositories, so private
   merged PRs are probably missed by search; asking for `repo` would fix that but grants
   write access to code, which is not worth it for a gate.
5. **How would you handle the exact 365-day boundary?** Age is the number of UTC
   calendar days between the creation date and today, so it does not depend on server
   time zone or time of day. Unit tests cover exactly 365/20/200 passing, 364/19/199
   failing one at a time, and creation times near UTC midnight and with a +02:00 offset.
