# ShipWeekend — Decisions

Each entry: the choice, the reason, and the option rejected.

## D-001 Orchestration: one foundation branch, then parallel worktrees
Foundation (dependencies, full Prisma schema, sign-in, test setup, layout) is built by one
subagent. After it is merged, up to 3 subagents run in parallel, each in
`.worktrees/<name>` on its own branch, only on tasks with disjoint files.
Rejected: building features strictly one after another (slower, no benefit once the
schema is fixed).

## D-002 `cacheComponents` is off
Almost every page reads the session and the database per request, so nothing would be
cached anyway. With Cache Components on, every such read needs a `<Suspense>` boundary or
the build fails, which adds risk for no user benefit here. `partialPrefetching` requires
`cacheComponents`, so it is off too.
Rejected: keeping the create-next-app default (`cacheComponents: true`).

## D-003 Prisma 7 with the `pg` driver adapter
Prisma 7.10.1 is the newest stable release (8.x is still a release candidate).
The earlier Prisma 6 draft schema is rewritten for 7.
Rejected: Prisma 6 (older major), Prisma 8 RC (not stable).

## D-004 The whole schema lands in the foundation migration
All tables in docs/PLAN.md §2 are created up front, including the CHECK constraints,
so parallel feature branches never need a migration. Schema changes are never parallel.
Rejected: one migration per feature (would force features to be built serially).

## D-005 JWT sessions, with the Prisma adapter for users and accounts
Auth.js Credentials sign-in (needed for the test sign-in path) only works with JWT
sessions. The adapter still stores `User` and `Account` (the GitHub token the gate needs).
Rejected: database sessions (cannot be combined with the Credentials test sign-in).

## D-006 Test sign-in is off whenever `NODE_ENV=production`
`ENABLE_TEST_LOGIN=true` turns on a username-only sign-in for local development and
Playwright. It is ignored in a production build, so Playwright runs against `next dev`
and the production build is verified separately with `pnpm build`.
Rejected: a flag that also works in production builds (could be switched on by mistake).

## D-007 Per-worktree test databases and ports
Tests in a worktree use a database name and dev-server port derived from the worktree
name, so parallel subagents cannot wipe each other's data.
Rejected: one shared test database (parallel runs would corrupt each other).

## D-008 Subagents run on Opus; the orchestrator plans, reviews and verifies
Owner instruction: every subagent is started with its model set to Opus explicitly
(the Agent tool's `opus` setting — the tool offers no version picker, so this is the
newest Opus it resolves to, expected to be Opus 5.5; the exact version is not visible to
the orchestrator). The first foundation subagent was started before this instruction on
the orchestrator's model; it was stopped after a few minutes with no files written and
restarted on Opus.

## D-009 Up to 10 parallel subagents; features built against shared contracts
Owner raised the parallel limit from 3 to 10. Features 2-10 are built at the same time,
each in its own worktree with a fixed list of files it may touch. Features that need a
page owned by another branch (join form on the idea page, demo and participation on the
team page, gate panel on settings, shipped projects and reliability on the profile) ship
as self-contained server components and are mounted in one integration step afterwards.
Rejected: waiting for each page to merge before starting the next feature (slower), or
letting two branches edit the same page (merge conflicts).
