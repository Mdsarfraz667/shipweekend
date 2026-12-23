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
| `confirmParticipationAction` | Auth, membership, unique `(team, confirmer, subject)` | Rewrite one row in a loop | None needed |
| `markNotificationReadAction`, `markAllNotificationsReadAction` | Auth, own rows only | Rewrite their own rows | None needed |

### Route handlers and public pages

| Entry point | What limits it today | What an abusive client could do | Recommendation |
|---|---|---|---|
| `POST /api/webhooks/github` | 1 MB body cap, HMAC signature | Unlimited bodies up to 1 MB, each read into memory and hashed, plus one log line each | Limit per IP before the body is read |
| `GET /api/teams/[id]/live` | Each stream closes after 5 minutes | Open thousands of streams, one query every 3 s each | A cap on open streams, not a rate (separate branch) |
| `GET /ideas?q=…` | 80 characters, 5 words, 100 per filter value | Unlimited unindexed `ILIKE` scans (one count and one list query per request) | Limit at the host/CDN, or per IP later |
| `/demos`, `/`, `/ideas/[id]`, `/teams/[id]`, `/u/[username]` | Page size | Several indexed queries per request | Limit at the host/CDN |
| `/_next/image` | Only `avatars.githubusercontent.com` | Make the server resize many different avatars | Limit at the host/CDN |
| `/dev/gate-preview` | Off when `NODE_ENV=production`, auth | Nothing | None needed |
