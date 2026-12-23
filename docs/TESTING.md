# ShipWeekend — Testing

## Commands

| Command | What |
|---|---|
| `pnpm test` | Vitest: unit + integration against real PostgreSQL |
| `pnpm test tests/integration/factories.test.ts` | one file |
| `pnpm test -t "duplicate JoinRequest"` | tests whose name matches |
| `pnpm test:e2e` | Playwright, projects `desktop` and `phone` (starts `next dev`) |
| `pnpm test:e2e tests/e2e/auth.spec.ts --project=desktop` | one spec, one project |
| `pnpm test:e2e:prod` | builds the e2e production build, then the same Playwright suite on `next start` |
| `E2E_TARGET=prod pnpm test:e2e tests/e2e/auth.spec.ts` | one spec on the e2e build you already built (`pnpm build:e2e`) |
| `pnpm check:prod-guards` | proof that a normal build has no test sign-in and no mock GitHub |
| `pnpm verify` | lint → typecheck → test → build |

## Databases and ports (D-007)

`tests/setup/isolation.ts` decides, from the current directory:

| Where | Vitest DB | Playwright DB | Playwright port |
|---|---|---|---|
| repo root | `TEST_DATABASE_URL` (`shipweekend_test`) | `shipweekend_test_e2e` | 3001 |
| `.worktrees/<name>/` | `shipweekend_test_<name>` | `shipweekend_test_e2e_<name>` | 3100 + hash(name) % 800 |

Global setups create the database if missing and run `prisma migrate deploy`. Vitest
runs test files one at a time (`fileParallelism: false`); call `resetDb()` in
`beforeEach` of every database test. Playwright empties its database once at start;
use `uniqueUsername()` so tests never collide.

## Dev server and production build (D-032)

`pnpm test:e2e` uses `next dev`. `E2E_TARGET=prod` makes `playwright.config.ts` serve
`.next-e2e` with `next start` instead, on the same port and database, with the same setup.
Run `pnpm build:e2e` again after changing app code: `next start` does not rebuild.

- The e2e build is a real production build with the test sign-in compiled in. It is refused
  unless the database is a test database on this machine and `AUTH_URL` is local. Never
  deploy it. `pnpm start:e2e` serves it by hand, on `localhost` only.
- `pnpm check:prod-guards` uses the Playwright port and database of the checkout, so do not
  run it during a Playwright run. Run `pnpm build:e2e` first to include its control step.
- A test may check `isProdTarget` (`tests/e2e/target.ts`) only where the two servers differ
  on purpose, with a comment. If a test fails only on the production build, fix the app.

## Writing tests

- Services: `(actorId, input, deps)`; pass `testDeps({ now, github, email })` from `tests/factories.ts`.
  Emails: pass `email: recordingEmail()` and read `.sent`; nothing is ever sent in tests.
- Data: `createUser`, `createIdeaWithTeam`, `addMember`, `createJoinRequest`, `startTeam`,
  `createDemo` (see `tests/factories.ts`). No database mocking.
- `server-only` is stubbed in Vitest, so server modules import fine.
- E2E sign-in: `signInAs(page, username, gate)` from `tests/e2e/helpers.ts`.

## Accessibility scans and overflow checks

- Scan only through `expectNoSeriousAxeViolations` / `expectNoAxeViolations` in
  `tests/e2e/helpers.ts`. They wait for a non-empty document title first. Next.js streams
  `<title>` apart from the page and mounts a new one on every navigation and refresh, so
  under `next dev` the document can have no title for about 0.3 s (up to 2 s on a loaded
  machine) after the content is visible or after a server action. A page that never gets a
  title still fails, and the `document-title` rule stays on.
- In a production build the title came before the page content, before the `load` event and
  before the route announcer spoke, also with 150 ms added to every database round trip.
  So `htmlLimitedBots` (which blocks the response until the title is known) is not set.
- `expectNoHorizontalScroll` measures once, on purpose: an overflow is a layout bug, not a
  timing problem. It compares with the layout width, because `window.innerWidth` grows with
  the overflow in the `phone` project and hides part of it.
- User-written text can be one word as long as its limit allows. `main` in `globals.css` sets
  `overflow-wrap: anywhere` for everything inside it; do not add `break-words` there, it is
  weaker (flex items cannot shrink below the word). `long-words.spec.ts` fills every text
  field with such words and measures each page that shows them at 320px. Text widths depend
  on the machine's fonts, so it uses words that are too long in any font.
