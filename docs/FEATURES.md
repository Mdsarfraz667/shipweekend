# ShipWeekend — features after v1-core

One short spec per feature, written before it is built: what, why, how it is tested.
The outcome (merged commit, tag, or "abandoned") is added when the work ends.

## F-12 Explainable teammate matching (tag `v1.1-matching`)

**What.** The app says, in plain words, why a developer fits a role. No hidden score.

- Browse page (`/ideas`), signed-in viewer with a completed profile: each idea card
  shows a fit line for the viewer's best-fitting open role, e.g. "Good fit for Backend"
  and the reasons below it.
- Idea page (`/ideas/[id]`), same viewer: one fit block per open role, with all reasons.
- Idea page, owner: next to each pending join request, why that requester fits the role
  they asked for.
- Signed-out viewers see nothing extra. A signed-in viewer without a completed profile
  sees one line with a link: "Complete your profile to see how you fit."

**Reasons, always shown as sentences:**

1. Skills: which of the idea's stack tags and which skills implied by the role name the
   developer has, and which are missing. "You know 2 of the 3 stack technologies:
   TypeScript, Node.js. Missing: PostgreSQL." Stack tags are free text and profile
   skills are fixed ids, so both are normalised (lowercase, letters and digits only:
   "Next.js" = "nextjs"). Role names map to skill groups by keyword (frontend, backend,
   mobile, design, data, devops, QA/testing, docs); an unknown role name adds nothing.
2. Experience level: the developer's level next to the owner's. "Advanced, the same
   level as the owner." / "Intermediate; the owner is Expert."
3. Time zone: hours of shared daytime (09:00–22:00 local time) with the owner on the
   idea's Saturday, computed from the two IANA zones for that date so daylight saving is
   right. "9 hours of shared daytime with the owner (Europe/Berlin)."

**Fit label** from fixed, documented rules, not weights: "Strong fit" (at least half of
the stack or a role skill, and 6 or more shared hours), "Good fit" (at least one
matching skill and 3 or more shared hours), otherwise "Partial fit". The label never
hides the reasons, and nothing is ranked or filtered by it: the list order stays
soonest weekend first, so pagination is unchanged.

**Why this one first.** The owner asked for it first. It answers the two questions that
decide whether a team forms: "which idea should I ask to join?" and "which request
should I accept?". It uses only data already on public profiles (skills, level, time
zone), so it needs no schema change and exposes nothing new.

**Rules kept.** Pure function in `src/lib/matching.ts` (no database, no clock); the
queries add the viewer's and owner's public profile fields. No client-side fetching.
Matching never changes who may request or accept: the gate and team rules are untouched.

**How it is tested.**

- Unit: skill normalisation, role keywords, missing skills, level sentence, shared
  hours across zones including a daylight-saving date and zones with no overlap, label
  rules at each boundary.
- Integration (real PostgreSQL): the browse and idea queries return fit only for a
  signed-in viewer with a completed profile; never for a signed-out one; the owner sees
  fit for pending requesters only on their own idea; no private field (email, gate
  numbers) is added to any result.
- Playwright, desktop and phone: fit line on a browse card, fit blocks on the idea
  page, requester fit for the owner, the "complete your profile" line, nothing for a
  signed-out visitor; axe on the changed pages; no overflow at 320px.

**Outcome.** Built as specified: pure matcher `src/lib/matching.ts` with rules in `src/config/matching.ts`,
fit on browse cards, per open role on the idea page and per pending requester for the owner (decision D-020).
Merged as 3d8b14e, tagged `v1.1-matching`. No schema change.

## F-13 In-app notifications (tag `v1.2-notifications`)

**What.** A bell in the header with an unread count, and a page `/notifications` that
lists the newest first. Five events create notifications:

| Event | Who is told |
|---|---|
| Join request received | the idea owner |
| Join request accepted | the requester |
| Join request declined | the requester (also when the idea is closed and pending requests are declined) |
| Team started | every member except the one who started it |
| Demo submitted (first submit, not edits) | every member except the submitter |

Each row links to the idea or team page. Opening the page does not mark anything;
"Mark all as read" and a per-row "Mark as read" do. The bell shows the count (capped
display "9+") as text for screen readers too ("Notifications, 3 unread").

**Why.** Today an owner only learns about a request by opening the idea page, and a
requester only learns the answer by going back to look. On a 48-hour timeline that
delay decides whether a team forms. F-13 itself is in-app only. Emails for the three
join-request events were added later, before launch (decision D-033).

**Design.** One new table `Notification` (id, userId, type enum, ideaId?, teamId?,
actorId?, createdAt, readAt?), index (userId, readAt, createdAt). One migration. The row
is written inside the same transaction as the event (request, accept, decline, close,
start, first demo submit), so a notification exists exactly when the event happened.
Text is built at read time from the type and the linked rows, so it never goes stale
and stores no copy of user text. Reads and "mark read" take the user id from the
session; a user can never read or mark another user's rows. The list is paginated and
capped. No polling and no push: the count is read on each page load (live updates are
a later feature).

**How it is tested.**

- Integration (real PostgreSQL): each of the five events creates the right rows for the
  right users and none for the actor; a failed or refused action creates none (rolled
  back with the transaction); demo edit creates none; mark-read only touches the
  caller's rows; another user's notification id is refused; unread count is right.
- The existing race test still holds: 20 simultaneous accepts create exactly as many
  "accepted" notifications as members added.
- Playwright, desktop and phone: owner sees the bell count after a request, opens the
  list, follows the link, marks as read and the count drops; requester sees "accepted";
  empty state; axe; 320px.

**Outcome.** Built as specified: `Notification` table (migration `20261222215835_notifications`), rows written by
`notify(tx, rows)` inside each event's transaction, header bell and `/notifications` with mark-read (decision D-021).
Merged as db67e63, tagged `v1.2-notifications`. One migration.

## F-14 Owner dashboard (tag `v1.3-dashboard`)

**What.** One private page, `/dashboard` ("My weekend"), linked from the header for
signed-in users, with three sections:

1. **Pending requests** across all the viewer's ideas, oldest first: requester, role,
   idea, message, when; Accept and Decline right there (the same server actions as on
   the idea page, so every rule and lock is the same).
2. **My ideas**: every idea the viewer owns, with its state (the same words as the idea
   badge: Open, Team full, Building, Shipped, Weekend over, Closed), members "2 of 4",
   pending-request count, weekend date, links to the idea and team pages.
3. **My teams**: every team the viewer is on (owned or joined), with role, stage, the
   goal, tasks done "1 of 5", whether a demo is in, and what to do next in one plain
   sentence ("Set the goal", "Start the team", "Submit the demo before Monday 00:00
   UTC", "Confirm who took part").
   Also **My requests**: the viewer's own join requests that are still pending.

Empty states say what to do ("Post an idea" / "Browse ideas").

**Why.** An owner with two ideas, or a developer on two teams, has to open each page to
find what is waiting. On a 48-hour clock the thing that matters is "what needs me now".
Everything on the page already exists; this is one place to see it.

**Design.** No schema change. One query module `src/server/queries/dashboard.ts`, all
filtered by the session user id on the server; the "next step" sentence is a pure
function of team state and time (`src/lib/next-step.ts`). Lists are capped (newest 50
ideas/teams, 100 pending requests) with a count when more exist. Accept/Decline reuse
the existing actions and revalidate the dashboard.

**How it is tested.**

- Unit: the next-step sentence for every team state and around the Monday boundary.
- Integration (real PostgreSQL): the query returns only the viewer's ideas, teams and
  requests; another user's pending requests never appear; counts are right; signed-in
  user with nothing gets empty lists; no private field of other users (email, gate
  numbers) in the serialized result.
- Playwright, desktop and phone: owner sees a pending request and accepts it from the
  dashboard, the member count changes; member sees the team and its next step;
  empty state for a fresh user; signed-out visit redirects to sign-in; axe; 320px.

**Outcome.** Built on `feat/14-dashboard`: `/dashboard` ("My weekend") with pending requests (Accept/Decline via the
existing actions, requester fit), my ideas, my teams with a next-step sentence, and my requests; see D-022.
Merged as 11fd0af, tagged `v1.3-dashboard`. No schema change.

## F-15 Idea search and weekend countdown (tag `v1.4-search-countdown`)

**What.**

- Search: a "Search" text field on `/ideas`, next to the existing filters, kept in the
  URL as `q`. It matches words in the title, the problem text and the stack tags,
  case-insensitively; every word must match somewhere (AND). It combines with the
  skill, role and date filters and with pagination, and the count line says
  "3 open ideas matching “invoice”". The no-results state offers "Clear search".
- Countdown: idea cards, the idea page and the team page say where the weekend is in
  plain words: "Starts in 3 days", "Starts tomorrow", "Starts today", "Weekend in
  progress: 1 day 5 hours left", "Ended 2 days ago". On the team page a started team
  also sees the time left to submit the demo.

**Why.** Browse has filters for exact stack tags and role names, but a developer
looking for "invoice" or "discord bot" has to read every card. And every decision in
this product depends on how close the weekend is, yet pages show only a date.

**Design.** No schema change. Search uses `ILIKE` with escaped wildcards on title and
problem plus a case-insensitive match on stack tags, inside the same `browseWhere` as
the other filters, so list, count and pages cannot disagree. `q` is validated with Zod
(trimmed, at most 80 characters, at most 5 words; extra words are ignored). Trade-off
recorded: at this size a sequential scan is fine; a `tsvector` column with a GIN index
is the next step if the table grows, and needs a migration. The countdown is a pure
function of the weekend date and `deps.now()` (`src/lib/countdown.ts`), rendered on the
server in UTC like every other date in the app; it is not a ticking client clock, so it
is correct at page load and cannot disagree with the server's rules.

**How it is tested.**

- Unit: countdown sentences at every boundary (days before, Friday, Saturday 00:00 UTC,
  during, Monday 00:00 UTC, after), singular and plural; `q` parsing (trim, length,
  word cap, wildcard characters `%` and `_` treated as text).
- Integration (real PostgreSQL): title match, problem match, stack match, two words
  AND, no match, combination with each existing filter, count and pagination with `q`,
  the browse rule (D-017) still applies, `%` and `_` do not act as wildcards.
- Playwright, desktop and phone: search finds an idea and keeps `q` in the URL through
  pagination and filter changes; "Clear search"; countdown text visible on card, idea
  page and team page; axe; 320px.

**Outcome.** Built: `q` search (ILIKE on title/problem, lower-cased tag match, words ANDed) inside `browseWhere`,
and `src/lib/countdown.ts` sentences on cards, idea page and team page plus "Demo due in …"; no schema change (D-023).
Merged as 5bc05c5, tagged `v1.4-search-countdown`. No schema change.

## F-16 GitHub webhook: repo activity on the team page (tag `v1.5-webhooks`)

**What.** A route `POST /api/webhooks/github` that accepts GitHub webhook deliveries
for a team's repository and shows them on the team page as "Repo activity": pushes
("Ana pushed 3 commits to main: “Add clock screen”"), pull requests opened and merged,
and the `ping` GitHub sends when the webhook is created. The owner's Links card gains a
"Connect repo activity" block with the payload URL and the steps to add the webhook in
the repository's settings.

**Why.** The team page shows what people say they did (tasks, updates). Commits and
merged pull requests show what actually happened, which is the proof-of-work the
product is about, without anyone having to write an update.

**Design and security.**

- One secret for the whole app, `GITHUB_WEBHOOK_SECRET`, from the environment
  (placeholder in `.env.example`, listed in docs/SETUP_FOR_HUMAN.md; never committed).
  If it is not set the route answers 503 and stores nothing.
- Every delivery is verified before anything is parsed: HMAC SHA-256 of the raw body
  against `X-Hub-Signature-256`, compared in constant time. Missing or wrong signature
  → 401. Body size is capped (1 MB → 413). Only `ping`, `push` and `pull_request` are
  accepted; other events → 204 and nothing stored.
- The payload is parsed with Zod; only a few fields are kept (event type, actor login,
  branch, commit count, first commit message cut to 200 characters, pull request
  number, title and action, URLs checked to be `https://github.com/...`).
- A delivery is matched to a team by repository: the payload's `repository.html_url`,
  normalised, must equal a team's `repoUrl`. No match → 202 and nothing stored, so a
  valid signature alone cannot write into an arbitrary team.
- Replays: `X-GitHub-Delivery` is stored with a unique constraint; a repeated delivery
  → 200 and no second row.
- One new table `RepoEvent` (teamId, deliveryId unique, type, actorLogin, summary
  fields, url, occurredAt, createdAt), index (teamId, occurredAt). One migration.
  The team page shows the newest 20; the list is public like the repository link.
- The route never calls GitHub and never uses a user token. Tested with mocked payloads
  only; a real delivery from GitHub has not been received (it needs a public URL).

**How it is tested.**

- Unit: signature check (valid, wrong secret, tampered body, missing header, wrong
  prefix, different length), payload parsing for each event, repo URL normalisation.
- Integration (real PostgreSQL, calling the route handler with mocked requests): valid
  push and pull request deliveries create one row for the right team; bad signature →
  401 and no row; unknown repository → 202 and no row; replayed delivery id → one row;
  oversized body → 413; unsupported event → 204; no secret configured → 503; text from
  the payload is stored as text and rendered escaped.
- Playwright, desktop and phone: after a signed mocked delivery the team page shows the
  activity line; empty state before; owner sees the connect instructions and a
  non-member does not; axe; 320px.

**Outcome.** Built on `feat/16-webhooks`: signed `POST /api/webhooks/github`, `RepoEvent` table (migration `20261222231925_repo_events`), Repo activity on the team page and the owner's connect block (D-024).
Tested with mocked, signed payloads only (unit, integration on PostgreSQL, Playwright desktop + phone); no real GitHub delivery has been received.
Merged as 1a7f776, tagged `v1.5-webhooks`. Known limits at that time: one app-wide secret (an owner who is given it could forge events for another team's repository), no rate limit on the endpoint. Both are fixed: D-034 gives each team its own URL and secret (the design notes above describe the first version), D-030 adds the limit.

## F-17 Live team updates on the team page (tag `v1.6-live-team`)

**What.** When a teammate adds or ticks a task, posts an update, joins, starts the
team, submits the demo, or repo activity arrives, everyone who has the team page open
sees it within a few seconds without reloading. A small "Live" indicator shows the
connection state in words ("Live", "Reconnecting…"), and a polite status line says
"Updated just now" when new content has arrived.

**Why.** During the weekend the team page is the shared board. Today a member sees a
teammate's progress only after a manual reload, so two people pick the same task.
This is not chat: nothing new can be written through it; it only refreshes what the
page already shows.

**Design.**

- `GET /api/teams/[id]/live` is a Server-Sent Events stream (Node.js runtime). It sends
  no team content at all, only an opaque version string when the team's data has
  changed. The browser then calls `router.refresh()`, so the server components render
  again through the normal queries, and every permission rule (for example the chat
  link for members only) is applied exactly as on a normal page load. Nothing private
  can leak through the stream, and the stream needs no rules of its own beyond "the
  team exists" (the team page is public).
- The version is one cheap query: counts and newest timestamps of tasks, updates,
  members, repo events, plus the team's status, goal, links and demo timestamp, hashed.
  The server checks it every 3 seconds per open stream and sends an event only on
  change, with a heartbeat comment every 25 seconds.
- Limits: a stream closes itself after 5 minutes (the browser's `EventSource`
  reconnects on its own); the client closes it while the tab is hidden and when the
  weekend is over (nothing can change then); the id is validated; an unknown team
  answers 404.
- No schema change, no new dependency, no websocket server, no external service.
  Without JavaScript the page works as before. A form the user is typing in is not
  reset by a refresh (checked in the browser test).
- Trade-off recorded: polling the database inside the stream is simpler than Postgres
  `LISTEN/NOTIFY` and costs one small query per open page every 3 seconds; with many
  viewers `LISTEN/NOTIFY` or a shared in-process poller would be the next step.

**How it is tested.**

- Unit: the version changes for each kind of change and is stable when nothing changes.
- Integration (real PostgreSQL): the version query after each write (task add, toggle,
  assign, update, join accept, start, demo, repo event, link change); the route answers
  `text/event-stream`, sends the first version, sends a new one after a write (with a
  short injected interval), sends nothing when nothing changed, closes at the time
  limit, 404 for an unknown team, and never contains team text or the chat link.
- Playwright, desktop and phone: two signed-in members in two browser contexts; one
  posts an update and adds a task, the other sees both without reloading; text being
  typed in the other's form survives the refresh; the "Live" indicator; a signed-out
  visitor also gets the refresh but never the chat link; axe; 320px.

**Outcome.** Built on `feat/17-live-team`: `GET /api/teams/[id]/live` (SSE, version only), one snapshot query in `src/server/queries/live.ts`, the "Live" line on the team page (D-025). No schema change, no new dependency.
One small difference from the design: the chat link's text is not part of the version input; a change to it is seen through `Team.updatedAt`, so the private link never enters the hash. Tested with unit, PostgreSQL integration and Playwright (desktop + phone, two browsers) tests on the local dev server only; not measured under real load or behind a real proxy. Not merged or tagged yet.
Merged as 753b23e, tagged `v1.6-live-team`. No schema change, no new dependency.
Later: streams end after 50 seconds, are capped per viewer, and the page polls when they fail (D-029).

## F-18 A weekend that has passed (tag `v1.7-missed-weekend`)

Chosen by me after the six ordered features. The question I asked: what most helps a
developer form a team and ship on the weekend? Answer: the weekend date must mean
something. Today it does not, once it has passed.

**What.** An idea whose weekend is over and whose team never started is "missed":

- The server refuses a new join request, an accept, and "Start the weekend" for it
  (error `WEEKEND_OVER`, plain message). Today all three still work, which lets a team
  "start" a weekend that already ended and then never be able to add a task.
- It is no longer listed on `/ideas` and no longer counts as open on the home page.
  Its own page stays reachable and says "This weekend has passed" (it already shows
  that badge).
- The owner gets one action, on the idea page and on the dashboard: **Move to the next
  weekend**. It sets the weekend date to the coming Saturday (UTC), keeps the team,
  its members and its pending requests, and tells members and pending requesters with
  a notification ("moved to Sat 2 Jan 2027"). Nobody has to post the idea again.
- The dashboard's next step for a missed idea is "Move it to the next weekend or close
  it".

**Why.** Recorded as an open gap since the manual pass (docs/PROGRESS.md, "left").
A missed idea today is a dead end that still accepts people: a developer can request,
be accepted and then find a team that cannot do anything. Moving the date is the
honest repair, and it is the most common real case (one person dropped out, the rest
want to try next week).

**Design.**

- "Weekend over" is the existing rule (Monday 00:00 UTC after the Saturday), from the
  one existing function; no second definition.
- The checks go inside the existing locked transactions (`requestToJoin`,
  `acceptRequest`, `startTeam`), using `deps.now`.
- `rescheduleIdea(actorId, { ideaId }, deps)`: owner only; only when the team is
  FORMING, the idea is OPEN and the weekend is over; under the Team row lock; the new
  date is computed on the server (the client sends no date); notifications written in
  the same transaction. A started or shipped team can never be moved (D-018 stays:
  the record is fixed after start).
- Notifications need a new type. If the notification type is a database enum, this is
  one small migration (a new enum value), done alone, not in parallel with anything.
- Seed: one missed idea owned by a seed user, so the state can be seen.

**How it is tested.**

- Unit: the next-Saturday function around week edges (Saturday, Sunday, Monday 00:00,
  year end).
- Integration (real PostgreSQL): request, accept and start are each refused with
  `WEEKEND_OVER` one millisecond after the weekend ends and allowed one millisecond
  before; browse and the home count leave the idea out; reschedule as a non-owner, on a
  started team, on a closed idea, and before the weekend is over is refused;
  a successful reschedule keeps members and pending requests, writes one notification
  per member and per pending requester and none for the owner; after it, request,
  accept and start work again; two reschedules at once move the date only once.
- Playwright, desktop and phone: the owner opens the missed seed idea, sees the notice
  and the button, moves it, sees the new date and countdown, and the idea is back on
  `/ideas`; a visitor sees the notice and no request form; a member sees the
  notification; keyboard only; axe; 320px.

**Outcome.** Built on `feat/18-missed-weekend`: error code `WEEKEND_OVER`, `rescheduleIdea`, the owner's button on the idea page and dashboard, one migration (`20261223021307_idea_rescheduled`), one missed seed idea (D-026).
Differences from the text above: the home page has no count, only a list of open ideas, so that list is what is tested; browse already left missed ideas out, so only tests were added there; the Playwright tests make their own missed ideas instead of using the seed one. Also added: the team page shows a note instead of the start button once the weekend has passed.
Tested with unit, PostgreSQL integration and Playwright (desktop + phone) tests on the local dev server only. Known limit: changing the date in the edit form sends no notification. Not merged or tagged yet.
