# 22 — Rate limiting

An audit of every entry point that accepts a request, written before any code was changed,
then what was added. The decision and the rejected options are in `docs/DECISIONS.md` D-030.

## Before

Audited at `a50df21`. "Auth" means `requireUser()`: a session cookie checked against the
database. The only limit of any kind was the 60-second cooldown on the gate re-check.

### Sign-in and sessions

| Entry point | What limits it today | What an abusive client could do | Recommendation |
|---|---|---|---|
| `signInWithGithub` action (OAuth start) | Nothing | Start sign-ins in a loop. Each one signs cookies and builds a redirect: cheap, no database | Limit per IP |
| `POST /api/auth/signin/github` (the same start, called directly) | Auth.js CSRF cookie, which anyone can fetch from `/api/auth/csrf` | The same, going around the form, so a limit on the action alone is not enough | Same budget as the action |
| `GET /api/auth/callback/github` | State/PKCE cookie check | Replay a self-made state cookie with junk codes. Each one makes our server call GitHub's token endpoint; GitHub may then throttle our OAuth app for everybody | Limit per IP, separate budget |
| `testSignIn` action and `POST /api/auth/callback/test-login` | Off when `NODE_ENV=production` | Development only: create unlimited users | Generous limit per IP |
| `signOutAction`, `POST /api/auth/signout` | CSRF check | Clear their own cookie | None needed |
| `GET /api/auth/session`, `/csrf`, `/providers`, `/error`, `/signin` | Nothing | Cheap CPU only (one JWT decode, no database) | Leave to the host |

### Signed-in server actions

| Entry point | What limits it today | What an abusive client could do | Recommendation |
|---|---|---|---|
| `createIdeaAction` | Auth, GitHub gate | Fill `/ideas` with spam: four or more rows per call, no maximum per user | Limit per user |
| `updateIdeaAction` | Auth, owner, idea open | Rewrite their own idea in a loop (Team row lock each time) | Later |
| `closeIdeaAction` | Auth, owner; works once per idea | Nothing beyond their own idea | None needed |
| `rescheduleIdeaAction` | Auth, owner; works once per missed weekend | Refused calls only | None needed |
| `requestToJoinAction` | Auth, gate, unique `(ideaId, userId)` | One request, and one notification to the owner, on every open idea. Refused calls are unlimited and can each run a gate check | Limit per user |
| `acceptRequestAction`, `declineRequestAction` | Auth, owner; a request is decided once | Refused calls only | None needed |
| `recheckGate` | Auth, 60 s cooldown, GitHub's own limit | The cooldown reads, then writes: parallel clicks all pass it and all call GitHub | Atomic limit per user, keep the cooldown |
| `saveProfile` | Auth | Rewrite their own row in a loop | Later |
| `updateTeamSettingsAction`, `toggleTaskAction`, `assignTaskAction` | Auth, membership | Rewrite rows of their own team in a loop | Later |
| `startTeamAction` | Auth, owner; works once | Refused calls only | None needed |
| `addTaskAction` | Auth, membership | Unlimited rows on their own team | Later |
| `postUpdateAction` | Auth, membership | Unlimited rows on their own public team page | Later, first in line |
| `submitDemoAction` | Auth, membership, deadline, one demo per team | Rewrite one row in a loop | Later |
| `confirmParticipationAction` | Auth, membership, unique `(team, confirmer, subject)`; one answer each | Refused calls only | None needed |
| `markNotificationReadAction`, `markAllNotificationsReadAction` | Auth, own rows only | Rewrite their own rows | None needed |

### Route handlers and public pages

| Entry point | What limits it today | What an abusive client could do | Recommendation |
|---|---|---|---|
| `POST /api/webhooks/github` | 1 MB body cap, HMAC signature | Unlimited bodies up to 1 MB, each read into memory and hashed, plus one log line each | Limit per IP before the body is read |
| `GET /api/teams/[id]/live` | Each stream closes after 5 minutes | Open thousands of streams, one query every 3 s each | A cap on open streams, not a rate (separate branch) |
| `GET /ideas?q=…` | 80 characters, 5 words, 100 per filter value | Unlimited unindexed `ILIKE` scans (one count and one list query per request) | Limit at the host/CDN, or per IP later |
| `/ideas/new` (missed in the first audit, found in review) | Auth; a PASSED or FAILED result is reused for 24 h, an ERROR never | Each load with a stored ERROR calls GitHub (up to 10 s), writes the user and logs a line; parallel loads all go through | Reuse an ERROR briefly and limit per user |
| `/demos`, `/`, `/ideas/[id]`, `/teams/[id]`, `/u/[username]` | Page size | Several indexed queries per request | Limit at the host/CDN |
| `/_next/image` | Only `avatars.githubusercontent.com` | Make the server resize many different avatars | Limit at the host/CDN |
| `POST /api/unsubscribe`, `/unsubscribe` page (added after the audit, D-033) | Signed token; 4 KB body cap | Wrong tokens: one HMAC each, no database read. Valid tokens: one small write, only for the token's own user | Limit wrong tokens per IP; never a valid one |
| `GET /health`, `GET /health/live` (added after the audit, D-031) | One shared `SELECT 1`, 2 s answer, one log line per minute; `live` does no work | Cheap requests only | None in the app |
| `/dev/gate-preview` | Off when `NODE_ENV=production`, auth | Nothing | None needed |

## After

"429" means HTTP 429 with `Retry-After`. "Message" means a typed `RATE_LIMITED` result shown
in the form, for example "Please try again in 12 minutes." Rows marked "unchanged" have the
same protection as in the table above.

### Sign-in and sessions

| Entry point | Limit | Key | Response when limited |
|---|---|---|---|
| `signInWithGithub` action | 300 per 10 min | address (`sign-in-start`) | Message (`role="alert"`) |
| `POST /api/auth/signin/*` | the same budget, only with the CSRF cookie | address (`sign-in-start`) | 429, plain text |
| `/api/auth/callback/github` | 300 per 10 min, only with the PKCE cookie | address (`sign-in-callback`) | 429, plain text |
| `testSignIn` action, `POST /api/auth/callback/test-login` | 3000 per 10 min, development only | address (`test-sign-in`) | Message; 429 |
| Sign-out | unchanged | — | — |
| `/session`, `/csrf`, `/providers`, `/error`, `GET /signin` | unchanged | — | — |

### Signed-in server actions

| Entry point | Limit | Key | Response when limited |
|---|---|---|---|
| `createIdeaAction` | 10 per hour, valid forms only | user (`post-idea`) | Message (`role="alert"`) |
| `requestToJoinAction` | 20 per hour, valid forms only | user (`join-request`) | Message (`role="alert"`) |
| `recheckGate` | 10 per hour, plus the 60 s cooldown | user (`gate-recheck`) | Message (`role="status"`, as for the cooldown) |
| `updateIdeaAction`, `closeIdeaAction`, `rescheduleIdeaAction` | unchanged | — | — |
| `acceptRequestAction`, `declineRequestAction` | unchanged | — | — |
| `saveProfile` | unchanged | — | — |
| `saveEmailPreference` (added after the audit, D-033) | none, on purpose | — | — |
| `postUpdateAction` | 30 per hour, members only | user (`post-update`) | Message (`role="alert"`) |
| `addTaskAction` | 60 per hour, members only | user (`add-task`) | Message (`role="alert"`) |
| `revealWebhookSecretAction` (added after the audit, D-034) | 20 per hour, team owners only | user (`webhook-secret`) | Message (`role="alert"`) |
| `updateTeamSettingsAction`, `startTeamAction`, `toggleTaskAction`, `assignTaskAction` | unchanged | — | — |
| `submitDemoAction`, `confirmParticipationAction` | unchanged | — | — |
| `markNotificationReadAction`, `markAllNotificationsReadAction` | unchanged | — | — |

### Route handlers and public pages

| Entry point | Limit | Key | Response when limited |
|---|---|---|---|
| `POST /api/webhooks/github/<team id>` (one URL per team since D-034; all share the budget of the address) | 300 per min, before anything else | address (`webhook`) | 429, JSON |
| `GET /api/teams/[id]/live` | 30 per min per user, 150 per min per address, in memory per process; plus the cap on open streams (D-029) | user or address (`live-stream-*`) | 429, JSON; the page polls after three tries |
| `GET /api/teams/[id]/live/version` (added after the audit, D-029) | 60 per min per user, 300 per min per address, in memory per process | user or address (`live-poll-*`) | 429, JSON; the page waits for its next poll |
| `POST /api/unsubscribe`, `/unsubscribe` page | wrong tokens only: 60 per 10 min together, in memory per process; valid tokens none, on purpose | address (`unsubscribe-invalid`) | 429, plain text; the page shows the message with status 200 |
| `GET /health`, `GET /health/live` | none, on purpose | — | — |
| `/ideas/new`, and posting or joining with an old gate result | an ERROR is reused for 60 s; 10 GitHub checks per hour | user (`gate-check`) | Notice on the page; message in the forms |
| `/ideas?q=…`, `/demos`, `/` and the detail pages | unchanged | — | — |
| `/_next/image`, `/dev/gate-preview` | unchanged | — | — |

## Still not limited, and why

- **Profile saves, idea edits, team settings, task changes, demo saves.** They rewrite rows the user
  already owns, so the table does not grow.
- **The email setting** (`saveEmailPreference`). It writes one yes/no value on the user's own row,
  sends nothing and calls nobody.
- **Valid unsubscribe links.** They must always work. One can only switch off its own user's emails.
- **Emails themselves** have no limit of their own. One is sent per join request, accept or decline;
  requests are limited per user, and each request can be answered once.
- **Search and public pages.** A counter would add a database write to every page view, and
  the cost there is already the database. Limit these at the host or CDN.
- **`/health` and `/health/live`.** All probes share one query, and a 429 would make a load
  balancer drop a healthy instance (D-030).
- **The live routes across several instances.** Their counters are per process, so the real
  limit is multiplied by the number of instances. D-030 says why that is acceptable.
- **Sign-in requests without the Auth.js cookie.** Auth.js refuses them before it calls GitHub;
  counting them would let any website lock out its visitors' networks (D-030).
- **A flood from many addresses.** Limits per address cannot stop it. That is the host's job.
