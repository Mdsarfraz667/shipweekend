# Feature 5 — Browse, filter and paginate ideas

## What it does

`/ideas` is public. It lists OPEN ideas whose weekend is today or later (UTC, from
`deps.now()`), soonest weekend first, then newest. Filters live in the URL so a filtered
view can be shared:

| Param | Meaning |
|---|---|
| `skill` | A stack tag, **exact** match, case-insensitive (tags are stored lower-case, the filter is lower-cased). |
| `role` | Part of the name of an **open (unfilled)** role slot, case-insensitive **contains** (`front` matches "Frontend dev"). |
| `from`, `to` | `YYYY-MM-DD`, inclusive bounds on `weekendDate`. `from` in the past is raised to today. |
| `page` | 1-based. Page size `IDEAS_PAGE_SIZE` (12) in `src/config/ideas.ts`. |

Code: `src/lib/ideas-filters.ts` (pure parsing + URL building),
`src/server/queries/ideas.ts` (`browseWhere`, `listOpenIdeas`), `src/app/ideas/(browse)/` (page,
loading), `src/app/ideas/error.tsx`, `src/components/ideas/ideas-filter-form.tsx`, `idea-card.tsx`.

### Why `role` is "contains" but `skill` is exact

Stack tags are normalised on the way in (lower case, fixed charset), so exact matching is
predictable and can use the GIN index. Role names are free text ("Frontend", "Frontend
dev", "Front-end engineer"), so an exact match would miss most of what a visitor means.
The cost: "contains" cannot use a B-tree index (see below).

### What bad input does

`parseIdeaFilters` never throws. Each value: first value if repeated, trimmed, ignored
when longer than 100 characters. `skill` must look like a stack tag (≤ 30 chars, tag
charset) or it is dropped. `role` over 40 characters is dropped. Dates must be real
calendar dates (`2026-02-30` is dropped). `page` must be 1–10 000 digits-only, otherwise 1.
An inverted range (`from` after `to`) is swapped. A page past the end is clamped to the
last page by the query (it needs the count first). LIKE wildcards in `role` (`%`, `_`,
`\`) are escaped, so `role=%` matches nothing instead of everything.

## Three design decisions

1. **Filters in the URL with a plain GET form.** The form is `next/form` with
   `action="/ideas"`: without JavaScript it is an ordinary GET; with JavaScript it does a
   client-side navigation. The URL is the single source of truth, so sharing, the back
   button and reloading all work, and the server page renders exactly what the URL says.
   *Rejected:* client state + fetch — needs JavaScript, breaks sharing and back/forward.

2. **Offset pagination (`skip`/`take`) with a total count.** The page shows "N ideas" and
   page numbers, which needs the total anyway; the list of upcoming open ideas is small
   (it only ever holds the next ~6 months). *Rejected:* keyset (cursor) pagination — faster
   for deep pages, but it cannot jump to "page 5" and its URLs are opaque. If the table
   grew large, switching would only touch `listOpenIdeas`.

3. **Parsing is a pure helper with Zod and safe fallbacks, separate from the query.**
   The page passes `searchParams` to `parseIdeaFilters`, which returns a fully typed
   `IdeaFilters`; the query never sees raw strings. That makes the "never crash" rule
   unit-testable without a database. *Rejected:* returning a 400 page for invalid
   values — a typo in a shared link should still show ideas.

## Request path

1. Browser: `GET /ideas?skill=react&role=back&page=2` (link, shared URL, or the filter form).
2. The proxy (`src/proxy.ts`) adds the path header; `/ideas` is public, no redirect.
3. `src/app/ideas/(browse)/page.tsx` awaits `searchParams` (a Promise in Next 16) and calls
   `parseIdeaFilters` → `{ skill: "react", role: "back", from: null, to: null, page: 2 }`.
4. `listOpenIdeas(filters, getDeps())` builds one `where` with `browseWhere`, runs
   `count`, clamps the page, then `findMany` with `orderBy weekendDate asc, createdAt desc,
   id asc`, `skip`, `take`, selecting only card fields (team `memberCount`, open role
   names).
5. PostgreSQL returns rows; the page renders the count, the cards, the `Pagination`
   primitive (its links are built by `ideasHref(filters, page)`, so filters are kept) and
   the right empty state. `loading.tsx` shows a skeleton while this runs; any thrown error
   is caught by `error.tsx` with a retry button.

The SQL Prisma generates (checked with query logging):

```sql
SELECT … FROM "Idea"
WHERE "status" = 'OPEN'
  AND "weekendDate" >= $today AND "weekendDate" <= $to
  AND "stack" @> ARRAY[$skill]
  AND EXISTS (SELECT 1 FROM "RoleSlot" t0
              LEFT JOIN "TeamMember" j1 ON j1."roleSlotId" = t0.id
              WHERE j1."roleSlotId" IS NULL
                AND t0."name" ILIKE '%' || $role || '%'
                AND t0."ideaId" = "Idea".id)
ORDER BY "weekendDate" ASC, "createdAt" DESC, id ASC
LIMIT 12 OFFSET 12
```

## Which index serves which filter (and which do not)

| Filter | Index | How |
|---|---|---|
| `status = OPEN` + date range + sort | `Idea(status, weekendDate)` | Equality on the first column, range on the second: one contiguous slice of the B-tree, already in `weekendDate` order. Postgres only has to sort ties on `createdAt` (incremental sort) and can stop early for `LIMIT`. This is the main index for every browse request. |
| `skill` | GIN `Idea(stack)` | `stack @> ARRAY['react']` is a GIN-supported array operator (Prisma's `has`). Postgres can use it alone or combine it with the date index (BitmapAnd). Because tags are stored lower-case and the filter is lower-cased, exact match needs no `lower()` and stays indexable. |
| `role` | **not index-backed** | `ILIKE '%back%'` with a leading wildcard cannot use the B-tree `RoleSlot(name)` index, and neither can case-insensitive equality (that would need an index on `lower(name)` or `pg_trgm`, i.e. a schema change, which this feature was not allowed to make). The role check is a correlated `EXISTS` per candidate idea; Postgres can use `RoleSlot(ideaId, position)` (unique, `ideaId` first) to find that idea's at most 3 slots, and `TeamMember(roleSlotId)` (unique) for "is it filled" (I did not capture `EXPLAIN` plans on a large data set, so this is the expected plan, not a measured one). So the cost is ~3 tiny index lookups per idea that already passed the date/skill filters. `RoleSlot(name)` would help an *exact, case-sensitive* name search, which we chose not to offer. |
| Owner | `Idea(ownerId)` | Not used by browse; used by profile pages. |

At today's data sizes Postgres may still choose a sequential scan; that is expected and
fine. A trigram index (`pg_trgm` GIN on `RoleSlot.name`) would make the role filter
index-backed if it ever became slow — recorded as a possible later migration.

The `count(*)` runs the same `WHERE`, so it uses the same indexes.

## Permission checks

Browse is public and read-only, so there is no permission check — only data rules:
- Only `status = OPEN` and `weekendDate >= today` are ever returned, whatever the URL says
  (`from` in the past is raised to today). Closed ideas cannot be revealed by tweaking
  the query.
- The query selects card fields only — never emails, gate data or tokens.
- Inputs are parsed and length-limited before they reach Prisma; Prisma parameterises
  values, so there is no SQL injection, and LIKE wildcards are escaped.
- Someone could request `page=9999` repeatedly: it is clamped and costs one count plus
  one small query. Rate limiting is not in scope for this feature.

## Five likely interview questions

1. **How does a filtered view stay shareable?**
   The filters are the URL. The form submits with GET, the page reads `searchParams`, and
   pagination links are built from the parsed filters, so every state has a URL that
   reproduces it exactly, with or without JavaScript.

2. **What happens with `?page=abc` or `?from=2026-02-30`?**
   `parseIdeaFilters` uses Zod with `.catch` fallbacks: `page` becomes 1, the bad date is
   dropped, over-long values are ignored. A page past the end is clamped to the last page
   after counting. Unit tests cover each case and an e2e test checks the page returns 200.

3. **Which index does the skill filter use, and why does storing tags lower-case matter?**
   GIN on `stack`, through `stack @> ARRAY[tag]`. If tags were stored with mixed case, a
   case-insensitive match would need `lower()` on every array element, which the GIN
   index cannot serve. Normalising on write keeps the read indexable.

4. **Is the role filter fast?**
   Honestly, it is not index-backed: a contains search with a leading `%` cannot use a
   B-tree. It is cheap here because it runs only for ideas that already passed the
   indexed status/date (and skill) filters, and each idea has at most 3 slots found
   through the `(ideaId, position)` unique index. If it became a problem, a `pg_trgm` GIN
   index on `RoleSlot.name` is the fix.

5. **Why offset pagination instead of cursors?**
   The UI shows numbered pages and a total, and the data set is bounded (open ideas in the
   next six months). Offset is simpler and supports jumping to any page. The ordering
   includes `id` as a final tie-breaker so pages are stable even when many ideas share a
   weekend and a creation time.
