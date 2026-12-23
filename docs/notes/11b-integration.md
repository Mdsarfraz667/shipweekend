# 11b — Integration part B: join requests, ideas on the landing page and header, full flow

Part A mounted the gate, demo, participation and profile pieces. This step mounts the
last two features that were built behind placeholders (join requests on the idea page,
open ideas on the landing page), adds the header links, decides what closing an idea
does to pending requests, and proves the whole product in one Playwright test.

## What is mounted where

| Page | File | Renders |
|---|---|---|
| `/ideas/[id]` | `src/components/ideas/join-section.tsx` | re-exports `JoinSection({ ideaId })` from `src/components/join/join-section.tsx` (server-only), not from `@/components/join` (that index also exports client components). Owner → pending list with Accept / Decline and the decided ones; requester → form with only the open roles; own request → its status (Pending / Accepted / Declined, "cannot request again"); member → nothing; signed out → "Sign in to request"; closed / started / full → "Not taking requests" with the reason; stored gate FAILED → profile link. |
| `/` | `src/components/home/open-ideas-slot.tsx` (+ `Suspense` with `OpenIdeasSkeleton` in `src/app/(home)/page.tsx`) | first 3 ideas of the unfiltered browse list (`listOpenIdeas(EMPTY_FILTERS)`: OPEN, weekend today or later, soonest first), "All open ideas" → `/ideas`, an empty state ("Post the first one") and an inline error state (logged on the server) |
| header | `src/components/layout/site-header.tsx`, `nav-link.tsx` | "Ideas" for everyone, "Post an idea" (`/ideas/new`) for signed-in users, before "Profile". `aria-current="page"` as before; `NavLink` takes `excludes` so "Ideas" is not also current on `/ideas/new`. |

After an accept, `acceptRequestAction` revalidates `/ideas/<id>` and `/teams/<teamId>`;
`join.spec.ts` checks the new member on both pages.

## Decisions

1. **Closing an idea declines its pending join requests, in the same transaction.**
   `closeIdea` already takes the Team row lock (`SELECT … FOR UPDATE`) before its checks;
   after setting the idea CLOSED it runs
   `UPDATE "JoinRequest" SET status='DECLINED', decidedAt=now WHERE ideaId=$1 AND status='PENDING'`.
   Accept and decline take the same lock, so a close and an accept run one after the
   other: an accept queued behind a close sees the request DECLINED (and the idea CLOSED)
   and adds nobody; an accept that ran first committed before the close read anything.
   This also closes the "known residual" in `06-join.md` (closeIdea did lock the team row
   already; what was missing was the requests). Decided requests (ACCEPTED / DECLINED) keep
   their status and `decidedAt`. A refused close (not the owner, team started) changes nothing.
   Requesters see "Declined … you cannot request this idea again", which is true: the idea
   takes no requests.
   *Rejected:* leaving them PENDING (owners and requesters see a request that can never be
   accepted, and the owner list keeps offering an Accept button that always fails);
   deleting them (loses history and the unique (idea, user) row that prevents re-requests);
   a new status such as CANCELLED (schema change, not allowed here).
   Tests: `tests/integration/ideas-service.test.ts` → "closeIdea and pending join requests".

2. **`startTeam` does not check that the idea is OPEN.** Closing an idea stops new people
   from finding or joining it (it leaves browse, requests are refused, pending ones are
   declined), but the people who already formed a team may still set a goal, start and
   ship. Kept as it was, and pinned by `tests/integration/teams-closed-idea.test.ts`
   (closed idea: owner can still start; still no new requests; a member still cannot start).

3. **The landing strip uses its own compact card with an h3 title**, like part A's
   "Latest demos": the browse page's `IdeaCard` has an h2 title. It reuses `excerpt` and
   `StackTags` from the ideas components and the same query as `/ideas` (sliced to 3).

## The full-flow test (`tests/e2e/full-flow.spec.ts`)

Runs on `desktop` and `phone`, serial mode, five browser contexts.

Test 1 — all through the UI (database only read, to assert refused writes wrote nothing):
owner signs in from the header link → onboarding form → "Post an idea" in the header →
idea with Frontend + Backend for the next Saturday → Alice filters `/ideas` by skill,
opens it, requests Frontend → a user whose gate turns FAILED after loading the form is
refused by the server, then sees "GitHub experience required" → Bob filters by skill and
open role, requests Backend → owner accepts both (roles filled, 3 of 4, "This team is
full" for others) → owner sees the disabled Start button and the goal rule, saves the
goal, starts → Alice adds a task and posts an update → Bob submits the demo → signed
out: gallery (paged through "Next" links), demo detail page, Alice's profile under
Shipped projects with "Role: Frontend".

Test 2 — one database step: the idea's `weekendDate` is moved to a past Saturday with
plain SQL, because confirming opens only after the weekend and a test cannot wait for
one to pass (test 1 had to use an upcoming weekend to post the idea and submit the demo).
Then through the UI: owner and Bob each confirm Alice took part (no control for
themselves), and Alice's public profile shows 75 % from one team.

## Join e2e (`tests/e2e/join.spec.ts`)

Forged calls are real server action requests: the browser's request is captured
(`captureServerAction`, or `captureServerActionWithoutSending`, which aborts it so
nothing is written) and replayed with another user's cookies through the context's
`request` API. The RSC response carries the action's returned message.

- owner: no form; replaying a requester's "request to join" as the owner → "You cannot request to join your own idea.", no row;
- duplicate: form gone after a request; replaying it → "You have already requested…", still one row;
- decline: owner declines, "Decided (1)", requester sees Declined;
- non-owner accept: the owner's Accept is captured and aborted, replayed by the requester and by a stranger → "Only the idea owner can accept requests.", still PENDING, 1 member; then the real accept shows on idea and team pages and leaves only the other role in the form;
- full team of 4 (seeded) → "This team is full.", no form;
- axe (no serious/critical) and no horizontal scroll at 375 px: signed out, requester (form, error, sent), owner (with keyboard Tab from Accept to Decline).

## Not verified

- The landing "No open ideas right now" empty state and its error state are not covered
  by e2e: the shared e2e database always holds open ideas from parallel tests, and
  forcing a query failure needs a hook the app does not have.
- A close racing an accept is reasoned about (same row lock) and covered sequentially
  (close, then accept → refused); there is no concurrent close-vs-accept test.
