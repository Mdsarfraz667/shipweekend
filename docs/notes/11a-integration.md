# 11a — Integration part A: mounting the built features

> **Update 2026-12-23 (11d):** the last limitation below ("`/ideas` … has no route on this
> branch") no longer applies: the ideas branch is merged, and `/ideas`, `/ideas/new`,
> `/ideas/[id]` and `/ideas/[id]/edit` exist on `main`.

Features 3 (gate), 8 (demo), 9 (gallery / shipped projects) and 10 (participation /
reliability) were built as self-contained server components behind placeholder
"slots". This step mounts them, fixes the sign-in "no destination" heuristic, adds
header and landing page entries, and proves each piece in a real browser.

## What is mounted where

| Page | Slot (file) | Renders |
|---|---|---|
| `/settings/profile` | `GateSlot` (`src/components/profile/gate-slot.tsx`) | `GatePanel`: verified state, numbers vs thresholds with the gap, or the retry state; re-check button |
| `/teams/[id]` | `DemoSlot` (`src/components/teams/demo-slot.tsx`) | `DemoSection({ teamId })`: form for members of a STARTED/SHIPPED team before Monday 00:00 UTC, otherwise summary / reason / empty state |
| `/teams/[id]` | `ParticipationSlot` (`src/components/teams/participation-slot.tsx`) | `ParticipationSection({ teamId })`: members only; "opens on …" during the weekend, then one form per other teammate |
| `/u/[username]` | `ShippedProjects` (`src/components/profile/shipped-projects.tsx`) | demos of SHIPPED teams the user was on, with their role |
| `/u/[username]` | `Reliability` (`src/components/profile/reliability.tsx`) | `ReliabilityCard({ userId })`: score or "Not enough data yet" |
| `/u/[username]` | page | `VerifiedBadge` (replaces the page's hand-made badge; same `data-testid`) |
| `/` | `src/components/home/latest-demos.tsx` | up to 3 newest shipped demos (`getDemoGallery(1, 3)`), loading skeleton via `Suspense`, empty and error states |
| `/` | `src/components/home/open-ideas-slot.tsx` | `null` for now: the boundary where "Open ideas" goes; imports nothing from ideas |
| header | `src/components/layout/site-header.tsx`, `nav-link.tsx` | "Profile" for signed-in users; `aria-current="page"` on the active link |

Every slot keeps the team-page contract from `07-team.md`: it takes `{ teamId }`,
loads its own data, and returns a full `<section>` with an h2, or `null`. Heading
order (one h1, no skipped levels) is asserted in `integration-team.spec.ts`.

## Decisions

1. **The public profile looks up the user id in a separate, server-only helper**
   (`src/app/u/[username]/(found)/profile-user-id.ts`), by the canonical username, after the
   case redirect. The id is passed only to server components (`ShippedProjects`,
   `ReliabilityCard`), which render plain HTML.
   *Rejected:* adding `id` to `getPublicProfile` — that DTO is "what the page may
   show", an integration test pins its exact key set, and an id there is one prop
   away from a client component. The e2e test fetches the raw HTML (which also
   carries the RSC payload) and asserts no user id, email or gate number is in it.

2. **Sign-in posts an explicit `hasCallbackUrl` field ("1"/"0")** set by the sign-in
   page from whether its URL had a `callbackUrl` at all. The pure function
   `postSignInTarget` (`src/app/signin/sign-in-target.ts`) validates it with Zod:
   only exactly `"0"` together with a target of `/` sends the user through
   `/onboarding?next=/`; a missing or forged value counts as "present" and the user
   lands on the target. The target always goes through `safeCallbackUrl`, so the
   flag can add or skip the onboarding detour but never point anywhere else.
   *Rejected:* the `Referer` heuristic (browsers and privacy settings strip or trim
   it; `Referrer-Policy` changes would silently break onboarding), and a cookie set
   by the sign-in page (state that outlives the form, more moving parts).
   The helper lives next to the sign-in page because a `"use server"` file may only
   export async functions, and exporting it from `actions.ts` would also make it a
   public server action.

3. **The header's active-link state is a small client component (`NavLink`, using
   `usePathname`).** The root layout does not re-render on client-side navigation,
   so reading the path header on the server would leave `aria-current` stale.

4. **The landing strip uses its own compact card (h3 titles) instead of `DemoCard`.**
   `DemoCard` uses an h2 title for the gallery page; under the strip's h2 that
   would flatten the outline. A failing gallery query is caught, logged on the
   server and shown as an inline alert, so the landing page itself still renders.

5. **The existing "Ideas" header/footer links and the landing "Browse ideas" button
   were left as they were.** No new ideas link was added. They point at a route
   that does not exist on this branch yet (see "Not verified").

## Permission proofs added

The services already had integration tests for non-members (`demo-submit.test.ts`,
`participation.test.ts`). What was missing was proof through the real mounted form
and server action, so `integration-team.spec.ts` forges the hidden fields in the
browser and submits:

- demo form with `teamId` of a team the user is not on → "Only team members can
  submit the demo.", no demo row, team still STARTED;
- confirm form with a teammate already answered → `CONFLICT` message, still one row;
- confirm form with the viewer's own id → "You cannot confirm your own participation.";
- confirm form with another team's id → `FORBIDDEN` message, nothing written.

## Test seeding and time zones

Prisma stores `DateTime` as UTC wall time in `timestamp without time zone` columns.
Plain-SQL seeding with `now()` (or a JS `Date` through `pg`) stores the database
session's local time instead; on this machine that is hours ahead of UTC. Seeded
demos then sort above every demo the app creates, and a seeded `gateCheckedAt`
lands in the future (the cooldown said "wait 19260 seconds"). `tests/e2e/seed.ts`
writes every timestamp as `now() AT TIME ZONE 'UTC'`. The existing
`tests/e2e/demos.spec.ts` and `teams.spec.ts` still seed with `now()` (left
untouched), so `integration-team.spec.ts` finds the submitted demo on whichever
gallery page it currently sits instead of assuming page 1.

## Not verified

- The landing "No demos yet" empty state and the error state are not covered by an
  e2e test: the e2e database is shared by parallel tests, so it is never reliably
  empty, and forcing a query failure needs a hook the app does not have.
- The real GitHub OAuth sign-in button was not exercised (no GitHub app in tests);
  only the test sign-in form posts through the same `postSignInTarget`.
- `/ideas` is linked from the header, footer and landing page but has no route on
  this branch; those links 404 until the ideas branch is merged.
