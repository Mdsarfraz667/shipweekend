# Feature 9 — Public demo gallery and shipped projects

`/demos` lists every shipped demo, newest first, 12 per page. `/demos/[id]` shows one
demo with its team and their roles. `getShippedProjectsForUser(userId)` and the
`ShippedProjects` component give the public profile a "shipped projects" list.

Code: `src/app/demos/page.tsx`, `loading.tsx`, `error.tsx`, `src/app/demos/[id]/page.tsx`,
`not-found.tsx`; `src/server/queries/demos.ts`; `src/components/demos/*`
(`DemoCard`, `DemoScreenshot`, `DemoMembers`, `ShippedProjects`, `ShippedProjectsList`).
Tests: `tests/integration/demo-gallery.test.ts`, `tests/e2e/demos.spec.ts`.

## Three design decisions

1. **Plain `<img>` with a placeholder, not `next/image`.**
   Screenshot URLs can point at any host. `next/image` only loads hosts listed in
   `next.config.ts` and would make our server download and resize arbitrary URLs. A
   plain `<img>` is loaded by the visitor's browser, lazily, with a fixed 16:9 frame (no
   layout shift), `referrerPolicy="no-referrer"`, and a small client component that
   swaps in a "No screenshot" placeholder when the URL is missing or fails to load
   (it also checks, after hydration, for images that failed before React was ready).
   *Rejected:* `next/image` with a wildcard host (turns our server into an open image
   proxy), or downloading and storing the image ourselves (more work, SSRF risk).

2. **Offset pagination with the page number in the URL, ordered by `createdAt DESC, id DESC`.**
   `?page=3` is shareable and works without JavaScript. Bad values (`abc`, `0`, `-1`,
   `1.5`) become page 1; a page past the end shows an empty state with a link back.
   The `id` tie-breaker keeps the order stable when two demos share a timestamp.
   `Demo.createdAt` has an index. Editing a demo does not move it.
   *Rejected:* cursor pagination (better for infinite feeds of millions of rows, but
   cannot jump to "page 4" and is overkill for a weekend gallery).

3. **Explicit `select` shapes that only contain public fields.**
   Queries never return whole `User` rows. Members come back as
   `{ username, name, image, role }`; email, gate numbers and tokens are never
   selected, so they cannot leak into the HTML or the RSC payload. Only demos of
   SHIPPED teams are returned, both in the gallery and on the detail page.
   *Rejected:* `include: { user: true }` and trimming in the component (one forgotten
   trim leaks an email).

## Request path (open `/demos?page=2`)

1. Browser requests `/demos?page=2`. The proxy (`src/proxy.ts`) lets it through (public
   path) and adds the path header.
2. Next renders the root layout and, while data loads, streams `loading.tsx` (card
   skeletons).
3. `DemosPage` awaits `searchParams`, `parsePageParam("2")` → 2, then
   `getDemoGallery(2)` runs two queries in parallel: `count` and `findMany` (where
   team status = SHIPPED, order `createdAt DESC, id DESC`, `skip 12, take 12`, with
   idea title/stack/weekend and members with role slot).
4. Rows are mapped to `DemoView` (role = slot name, "Owner" for the owner) and rendered
   as `DemoCard`s plus `Pagination`. `generateMetadata` sets the title "Shipped demos
   (page 2)" and Open Graph/Twitter tags.
5. HTML streams to the browser; the screenshot component hydrates and lazy-loads
   images. Any thrown error renders `error.tsx` with a "Try again" button.

`/demos/[id]` is the same idea: `getDemoById` (wrapped in React `cache` so
`generateMetadata` and the page share one query), `notFound()` when unknown or not
shipped, Open Graph image = the screenshot when present.

## Permissions, and how someone might try to get around them

The gallery is public and read-only, so the "permission" is *what is public*:

- Only SHIPPED teams are shown. Guessing the id of a demo row whose team is not
  SHIPPED returns the not-found page (the query filters on status, not the page).
- No private fields are selected (see decision 3); tests assert that the JSON of the
  results contains no email.
- Malicious URLs: every link and image URL passes `isAllowedDemoUrl` (https only) again
  at render time, so `javascript:`/`data:` cannot become clickable even if they reached
  the database. External links use `rel="noopener noreferrer"`. A broken or hostile
  image URL just shows the placeholder; images cannot run script. The Open Graph image
  is the user's URL too — chat apps fetch it from *their* servers, not ours.
- `?page=` is parsed with a strict regex and capped, so huge or odd values cannot make
  the database do a giant OFFSET or crash the page.
- Member names are rendered as text and usernames are URL-encoded in `/u/<username>`.

## Likely interview questions

1. **Why does `/demos/<unknown>` return HTTP 200 instead of 404?**
   `/demos/loading.tsx` makes the route stream: the 200 status line is sent before the
   page calls `notFound()`. Next then renders the not-found UI and adds
   `<meta name="robots" content="noindex">`, so search engines do not index it. If a
   true 404 mattered, I would move the loading skeleton below the detail route (or
   remove it there) so the status is decided before streaming starts.

2. **How would this scale to 100,000 demos?**
   The count plus `OFFSET` gets slower on deep pages. Ordering already uses an indexed
   column; next steps would be cursor pagination (`WHERE (createdAt, id) < (…)`),
   caching the count, and a composite index matching the filter (status lives on Team,
   so possibly denormalising "shipped" onto Demo).

3. **Why not `next/image`? Isn't it "the right way"?**
   For our own or allow-listed images, yes. Here the hosts are unknown, and `next/image`
   would make our server fetch any URL a user types (a proxy and SSRF risk) or require a
   wildcard allow-list. The plain `<img>` with fixed aspect ratio, lazy loading and
   no-referrer gets most of the benefit without that risk.

4. **How do you make sure no email leaks to the page?**
   Explicit `select` for every query, with small view types (`DemoView`,
   `DemoMember`, `ShippedProject`). The integration tests serialise the results and
   assert there is no `email` key or address in them.

5. **How is the profile page going to show shipped projects if you did not build it?**
   I exported `getShippedProjectsForUser(userId)`, a presentational
   `ShippedProjectsList({ projects })` and an async `ShippedProjects({ userId })` that
   loads and renders with an h2 heading. The profile page only has to mount
   `<ShippedProjects userId={user.id} />`. The role shown is the slot name, or "Owner".
