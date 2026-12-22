# Feature 8 — Demo submission

A team member submits the team's demo (live URL, repo URL, description, optional
screenshot URL). There is one demo per team; submitting again edits it. The first
submit marks the team SHIPPED.

Code: `src/server/services/demos.ts` (rules), `src/server/actions/demos.ts` (thin
action), `src/server/queries/demos.ts` (`getTeamDemoContext`),
`src/components/demos/demo-section.tsx` + `demo-form.tsx` (UI), `src/config/demos.ts`
(limits, `isAllowedDemoUrl`). Tests: `tests/integration/demo-submit.test.ts`,
`tests/unit/demo-rules.test.ts`.

## Three design decisions

1. **Upsert on `teamId`, with the team row locked (`SELECT … FOR UPDATE`).**
   The database already says "one demo per team" (`Demo.teamId` is unique), so the
   service writes with `upsert` instead of "find, then create or update". Locking the
   team row first makes two members who press Submit at the same moment queue up: the
   first creates, the second edits. Without the lock both could try to INSERT and one
   would crash on the unique index.
   *Rejected:* a separate "create demo" and "edit demo" action (two code paths, and the
   client would have to know which one to call — a race again).

2. **The deadline is a pure rule shared by the service and the UI.**
   `demoEditability({ isMember, status, weekendDate, now })` returns
   `edit | not-member | not-started | closed`. The service uses it to refuse; the
   `DemoSection` uses it to decide whether to show the form or an explanation. The
   weekend closes at `weekendEnd(saturday)` = Monday 00:00 UTC; at exactly that instant
   it is closed (`now >= end`). Time comes from `deps.now()`, so tests pin it.
   *Rejected:* checking the deadline only in the UI (anyone can post to the action
   directly), or two copies of the rule (they drift apart).

3. **Shipping happens in the same transaction as the first demo write.**
   `status = SHIPPED, shippedAt = now` is set only when the team was not SHIPPED yet,
   inside the same transaction as the upsert. So a team is never "shipped without a
   demo" or "has a demo but not shipped", and later edits do not move `shippedAt`.
   The original submitter (`submittedById`) is also kept on edits.
   *Rejected:* marking SHIPPED in a second step after the demo write (a crash between
   the two leaves inconsistent data).

## Request path (submit the form)

1. Browser: the user fills `DemoForm` (a client component using `useActionState`) and
   presses **Submit demo**. React posts the form data to the server action
   `submitDemoAction`. The button shows "Saving…" while pending.
2. Server action: `requireUser()` reads the Auth.js session cookie and re-reads the
   user from PostgreSQL (signed-out → redirect to `/signin`). It copies the four text
   fields and the hidden `teamId` out of `FormData` and calls
   `submitDemo(user.id, input, getDeps())`.
3. Service: Zod validates the input (https URLs, length limits). Then one transaction:
   lock the team row → read the team status, the idea's weekend date and whether the
   actor is in `TeamMember` → apply `demoEditability` → `upsert` the demo → set
   SHIPPED if needed. Returns `Result<{ demoId }>`.
4. Back in the action: an error becomes form state (message + field errors + the
   values the user typed, so nothing is lost). Success calls `revalidatePath` for
   `/teams/<id>`, `/demos` and `/demos/<demoId>` and returns a success message.
5. Browser: React re-renders the form with the new state (errors next to fields with
   `aria-invalid`/`aria-describedby`, or a `role="status"` success message and a link
   to the demo page).

## Where permissions are checked, and how someone might try to get around them

All rules live in `submitDemo` on the server. The UI only hides the form; it is not the
security boundary.

| Attempt | What stops it |
|---|---|
| Not signed in, posting to the action directly | `requireUser()` in the action. |
| Signed in, but sends another team's `teamId` (hidden field is editable) | The service checks membership in the database for *that* team → `FORBIDDEN`, nothing written. The user id never comes from the form. |
| Submitting for a FORMING team | `RULE_VIOLATION`. |
| Editing after Monday 00:00 UTC (e.g. a tab left open) | Server clock check → `RULE_VIOLATION`. The browser's clock is never used. |
| Creating a second demo | Impossible: upsert on the unique `teamId`, plus the unique index as a backstop. |
| Overwriting `shippedAt` or `submittedById` | Not accepted as input; only set by the server. |

**Malicious URLs.** The URLs are shown to everyone, so they are an attack surface:

- `javascript:alert(1)` as the live URL would run script when a visitor clicks it;
  `data:text/html,…` could show a fake page. Both are rejected: only `https:` URLs
  with a host and no `user:password@` part, at most 300 characters, pass
  `isAllowedDemoUrl`. The same check runs again before rendering any link or image, so
  even a bad value written straight into the database is not rendered.
- A link to a hostile site: links open with `target="_blank" rel="noopener noreferrer"`,
  so the other page cannot reach back through `window.opener` and does not learn which
  page the visitor came from.
- The screenshot URL is loaded by the visitor's browser (a plain `<img>`, never fetched
  by our server, so no SSRF). `referrerPolicy="no-referrer"` hides where it is shown.
  An image request cannot run script. The worst case is an offensive picture or a
  tracking pixel that sees the visitor's IP — an accepted risk for user content,
  mitigated later by moderation if needed.
- Description text is rendered as text by React (escaped), never as HTML.

## Likely interview questions

1. **Why not just check "is a member" in the page and hide the form?**
   Hiding is a convenience. Server actions are public HTTP endpoints: anyone can post
   to them with any `teamId`. The service reads membership from the database for the
   team in the request and refuses otherwise. Tests call the service directly with a
   non-member and assert `FORBIDDEN` and zero rows.

2. **What happens if two teammates submit at the same second?**
   Both transactions try to lock the same `Team` row; the second waits. The first
   creates the demo and ships the team; the second sees the existing demo and updates
   it. There is a test that fires two submits at once and asserts one demo row. The
   unique index on `Demo.teamId` is the final backstop.

3. **How do you test a deadline without waiting for Monday?**
   The clock is injected (`deps.now`). Tests pass `testDeps({ now })` with 1 ms before
   Monday 00:00 UTC (allowed) and exactly Monday 00:00 (refused), so the boundary is
   pinned down, not guessed.

4. **Why validate URLs yourself instead of `z.url()`?**
   A generic URL check accepts `javascript:`, `data:` and `http:`. The rule we need is
   narrower — https, a real host, no credentials, a length cap — and the same function
   is reused at render time as defence in depth, so it lives in one pure, unit-tested
   function.

5. **Why does the first submit change the team status in the same transaction?**
   "SHIPPED" means "has a public demo". If the two writes were separate, a failure in
   between would leave a demo the gallery hides, or a shipped team with nothing to
   show. One transaction makes them succeed or fail together.
