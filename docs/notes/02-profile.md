# Feature 2 — Developer profile and public profile page

> **Update 2026-12-23 (11d):** decision 3 below describes the first version. The `Referer`
> heuristic was replaced in integration part A by an explicit hidden form field: both
> sign-in forms post `hasCallbackUrl` ("1" or "0"), and `postSignInTarget` in
> `src/app/signin/sign-in-target.ts` sends the user through `/onboarding?next=/` only when
> the target is "/" and the field says the sign-in page had no `callbackUrl`. The
> `Referer` header is no longer read. The text below is kept as history.

What it does: a signed-in developer fills in a bio, 1–15 skills from a fixed list, an
experience level, a time zone and their weekend availability. New users see this as
`/onboarding`; later they edit it in `/settings/profile`. Anyone, signed in or not, can
open `/u/<username>` to see the profile, a "Verified developer" badge (stored gate
result), shipped projects and reliability (both placeholders for later features).

## Three main design decisions

1. **The service takes no user id in its input.** `updateProfile(actorId, input, deps)`
   gets the actor id from the caller (the action reads it from the session), and the Zod
   schema only has the five profile fields. Unknown keys such as `id`, `userId`,
   `username` or `gateStatus` are dropped by Zod before anything reaches Prisma, and the
   write is always `where: { id: actorId }`.
   *Rejected:* an input with `userId` plus a check `userId === session.user.id`. It works,
   but it is one forgotten `if` away from letting anyone edit anyone.

2. **Skills are a fixed list of lowercase ids (`src/config/profile.ts`).** Input is
   trimmed, lowercased and de-duplicated, then every item must be in the list; the 1–15
   limit is counted after de-duplication. The list is the input for later team matching,
   so free text would make matching unreliable ("JS", "javascript", "Java Script").
   *Rejected:* free-text tags with a max length (simpler UI, useless for matching).

3. **New users reach onboarding only when they signed in without a destination.** The
   sign-in page always posts a normalised `callbackUrl` ("/" when there was none or when
   it was unsafe), and that page is outside this feature's files. So
   `src/server/auth/actions.ts` looks at the sign-in page URL in the `Referer` header:
   if the target is "/" and the sign-in page had no `callbackUrl`, it redirects to
   `/onboarding?next=/`. Onboarding shows the form if the profile is incomplete, and
   otherwise forwards to `next` (or `/settings/profile` if no `next`). Someone who signed
   in to reach a specific page (e.g. `/settings/profile`) goes straight there; the
   settings page shows a "Complete your profile" prompt while the profile is incomplete.
   If the Referer header is missing, the user simply lands on "/" (safe fallback).
   *Rejected:* always redirecting to `/onboarding?next=<callbackUrl>` (simplest, but it
   breaks the existing sign-in e2e tests, which expect to land on the requested page) and
   changing `pages.newUser` in `src/auth.ts` (only covers OAuth, not test sign-in, and the
   file is owned by another feature).

Smaller choices: empty bio is stored as `null`; `profileCompletedAt` is set in the same
atomic batch as the update by a second `UPDATE … WHERE profileCompletedAt IS NULL`, so it
is set exactly once even when two first saves race; time zones are
`Intl.supportedValuesOf("timeZone")` plus "UTC" (Node's list does not contain "UTC"),
rendered on the server so the browser and server agree on the list.

**Username case.** GitHub logins are case-insensitive but the `username` column is a
case-sensitive unique. `/u/<name>` first tries an exact match (uses the unique index),
then a case-insensitive match (`mode: "insensitive"`, oldest user first). If the stored
spelling differs from the URL, the page permanently redirects to the canonical URL, so
each developer has exactly one URL. The parameter is checked against the GitHub login
pattern first, so junk never reaches the database. At larger scale a functional index on
`lower(username)` would avoid the sequential scan of the fallback query (needs a
migration, so not done here).

**404 status.** The app has a root `loading.tsx`, so the page shell is streamed before
the profile page runs. An unknown username therefore renders the not-found UI with
`<meta name="robots" content="noindex">` but an HTTP status of 200, and the canonical
case redirect is done client-side. Removing the root `loading.tsx` would give a real 404
and 308; it is outside this feature's files.

## Request path: "Save profile"

1. Browser: the `ProfileForm` client component submits the `<form action={…}>` built by
   `useActionState(saveProfile)`. React posts the form data to the current URL with the
   action id (works without JavaScript too).
2. `src/proxy.ts` passes the request through (sets the current-path header).
3. Server action `saveProfile` (`src/server/actions/profile.ts`):
   `requireUser()` reads the Auth.js session cookie (JWT) and confirms the user exists
   in the database; no session → redirect to `/signin`.
4. It reads only `bio`, `skills` (all values), `experienceLevel`, `timezone`,
   `availability` from the form, and calls `updateProfile(user.id, values, getDeps())`.
5. Service (`src/server/services/profile.ts`): Zod validates and normalises; on failure
   it returns `{ ok: false, error: { code: "VALIDATION", fieldErrors } }`. On success it
   runs one atomic batch: `UPDATE "User" SET <fields> WHERE id = actorId` and
   `UPDATE "User" SET profileCompletedAt = now WHERE id = actorId AND profileCompletedAt
   IS NULL`, then reads the saved row back.
6. PostgreSQL stores the row (`skills` is a `text[]` with a GIN index).
7. Back in the action: on error it returns form state with field errors and the typed
   values (so the form keeps them); on success it calls `revalidatePath` for the settings
   page and `/u/<username>`, then either redirects (onboarding → `next` or the public
   profile) or returns a success message (settings).
8. Browser: React re-renders the form with the new state. On error, focus moves to the
   error summary, which links to each invalid field; fields have `aria-invalid` and
   `aria-describedby` pointing at their error text. On success a `role="status"` message
   is announced.

## Where the permission checks are, and how someone might try to bypass them

- **Page level:** `src/proxy.ts` redirects requests without a session cookie away from
  `/onboarding` and `/settings/*` (optimistic only). Each page then calls `requireUser()`,
  which checks the session against the database.
- **Action level:** `saveProfile` calls `requireUser()` itself. Server actions are public
  HTTP endpoints, so the page check alone is not enough.
- **Service level:** the input has no identity field; the update is always on `actorId`.

Bypass attempts and why they fail:
- *Add `<input name="userId" value="victim">` or `id`/`username` to the form.* The action
  never reads those keys, and the service schema strips them. Tested in
  `tests/integration/profile-service.test.ts` ("only changes the actor's own row").
- *Call the action directly without a session (curl with the action id).*
  `requireUser()` redirects; nothing is written.
- *Forge a JWT.* It is signed with `AUTH_SECRET`; a JWT for a deleted user is treated as
  signed out because `requireUser` re-reads the user from the database.
- *Send `gateStatus=PASSED` or `profileCompletedAt` to get the badge or skip onboarding.*
  Stripped by the schema; the badge reads the stored gate column, which only the gate
  code writes.
- *Open redirect via `?next=https://evil.example`.* Both onboarding and the action pass
  `next` through `safeCallbackUrl`, which only allows same-origin relative paths
  (e2e test "an external next is ignored by onboarding").
- *Leak private data through the public page.* `getPublicProfile` selects a fixed list
  of columns and returns `verified: boolean` instead of gate numbers; tested by asserting
  the exact key set and that email, token and user id never appear.

## Five likely interview questions

1. **"How do you stop one user editing another user's profile?"**
   The user id never comes from the client. The action reads it from the signed session,
   the service's input type has no id field, and Zod strips unknown keys, so the only row
   that can be written is `WHERE id = <session user>`. A test smuggles `id`, `userId`,
   `username`, `email`, `gateStatus` and `profileCompletedAt` and asserts the other user's
   row is byte-for-byte unchanged.

2. **"Why validate in the service and not only in the form?"**
   The browser is not trusted: anyone can post to a server action. HTML attributes like
   `maxLength` are only a convenience. The service is the single place every write goes
   through (actions today, maybe an API or a script later), and it can be tested against
   real PostgreSQL without HTTP.

3. **"How is `profileCompletedAt` kept stable?"**
   It is set by its own `UPDATE … WHERE id = $1 AND "profileCompletedAt" IS NULL` in the
   same atomic batch as the profile update. The database decides: only the first save
   matches the row, later edits match nothing. No read-then-write, so no race. Tests save
   twice with different clocks (first timestamp survives) and run two first saves in
   parallel (exactly one reports first completion).

4. **"Why does `/u/Octo` work for user `octo`, and what is the cost?"**
   GitHub logins are case-insensitive, and people type URLs by hand. Exact match first
   (index), then a case-insensitive fallback, then a permanent redirect to the stored
   spelling so search engines and share links see one URL. The fallback query cannot use
   the unique index; at scale add an index on `lower(username)` or store a normalised
   copy.

5. **"How did you make the forms accessible?"**
   Each control has a visible label; skills are checkboxes inside a `fieldset` with a
   `legend`; errors are linked with `aria-describedby` and marked `aria-invalid`; after a
   failed submit focus moves to an error summary (`role="alert"`) whose links jump to each
   field; success is a `role="status"` message; touch targets are at least 44px; it is
   tested with axe (no serious/critical violations), at 375px width with no horizontal
   scroll, and filled in with the keyboard only in Playwright.
