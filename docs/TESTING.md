# ShipWeekend — Testing

## Commands

| Command | What |
|---|---|
| `pnpm test` | Vitest: unit + integration against real PostgreSQL |
| `pnpm test tests/integration/factories.test.ts` | one file |
| `pnpm test -t "duplicate JoinRequest"` | tests whose name matches |
| `pnpm test:e2e` | Playwright, projects `desktop` and `phone` (starts `next dev`) |
| `pnpm test:e2e tests/e2e/auth.spec.ts --project=desktop` | one spec, one project |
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

## Writing tests

- Services: `(actorId, input, deps)`; pass `testDeps({ now, github, email })` from `tests/factories.ts`.
  Emails: pass `email: recordingEmail()` and read `.sent`; nothing is ever sent in tests.
- Data: `createUser`, `createIdeaWithTeam`, `addMember`, `createJoinRequest`, `startTeam`,
  `createDemo` (see `tests/factories.ts`). No database mocking.
- `server-only` is stubbed in Vitest, so server modules import fine.
- E2E sign-in: `signInAs(page, username, gate)` from `tests/e2e/helpers.ts`.
