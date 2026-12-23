# Backup and restore

For a production PostgreSQL 16 database. **This procedure has only been exercised locally**
(the drill at the end), with seed data. It has never been run against a hosted or production
database: run the drill on your host before you rely on it.

## What to back up

- **The one PostgreSQL database** (`DATABASE_URL`). It holds everything the app stores.
- **Not in the database, so back up separately**: the environment variables (`AUTH_SECRET`,
  the GitHub OAuth client and secret, `GITHUB_WEBHOOK_SECRET`, `DATABASE_URL`). Keep them in
  a password manager or your host's secret store. If `AUTH_SECRET` is lost, set a new one:
  everybody is signed out, nothing else is lost. If `GITHUB_WEBHOOK_SECRET` is lost, set a new one:
  every team's webhook secret changes, and each owner must copy the new one into GitHub (D-034).
- **Nothing else exists.** The app stores no uploaded files (demo screenshots and avatars
  are links to other sites) and keeps no state on the server's disk. The code is in git.

## A dump is a secret

It contains, in plain text:

| Column | What it is |
|---|---|
| `Account.access_token` | GitHub OAuth token of each user (`read:user user:email`): works until revoked |
| `Account.refresh_token`, `Account.id_token`, `Account.session_state` | Other OAuth values, when the provider sends them |
| `Session.sessionToken`, `VerificationToken.token` | Auth.js tables; empty today (sessions are JWTs, D-005) |
| `User.email`, `User.name`, `User.username`, `User.githubId`, `User.image`, `User.bio`, `User.timezone` | Personal data |
| `Team.chatUrl` | Private invite link, shown to members only |
| `JoinRequest.message`, `ParticipationConfirmation.tookPart` | Private messages, and who said whom took part |

`RateLimit.key` holds user ids and a keyed hash (HMAC) of client addresses, no address itself.

So **never** put a dump in the git repository, CI artifacts, a public or shared bucket, chat,
email, or an unencrypted laptop folder. Store it encrypted, in a different account or
provider from the database, readable by the few people who may restore. Never load a
production dump into a development machine or the test databases.

If a dump leaks: revoke all user tokens of the GitHub OAuth app, rotate the database
password, and treat it as a personal data breach.

## Take a backup

```bash
read -rs BACKUP_DATABASE_URL      # paste the URL, press Enter: not shown, not in the shell history
export BACKUP_DATABASE_URL
bash scripts/backup.sh /secure/backup/dir
unset BACKUP_DATABASE_URL
```

In a scheduled job, let the secret store set the variable. Never type the URL on the command
line: it stays in the shell history. A password with `@`, `/`, `?`, `#` or `%` must be
URL-encoded (`@` is `%40`); the scripts refuse a URL they cannot split safely, and one with
the password in its query string.

The script runs this, without putting the password on the command line:

```bash
pg_dump --format=custom --no-owner --no-privileges --file=FILE.dump --dbname=URL
```

- `--format=custom` is compressed and is what `pg_restore` reads. `--no-owner` and
  `--no-privileges` let you restore under a different database user.
- `pg_dump` reads one consistent snapshot; the app can keep running.
- The client tools must have the **same major version as the server** (16); the scripts check
  this. `pg_restore` 17 or newer sends a setting PostgreSQL 16 rejects, so the whole restore
  fails, and a newer `pg_dump` writes files that `pg_restore` 16 cannot read.
- After writing, the script reads the whole dump back, so a cut-off file is noticed.
- Use the host's **direct** connection URL, not a pooled (PgBouncer) one, and remove Prisma-only parameters such as `?schema=public`.
- The file is readable by you only (mode 600). The script refuses to write inside the
  repository. Encrypt the file before copying it anywhere, for example with
  `age -r <public key> -o FILE.dump.age FILE.dump`, then delete the plain one.

## Restore

Always into a **new, empty** database, then switch the app over:

```bash
createdb shipweekend_restored                       # or create it in the host's console
read -rs RESTORE_DATABASE_URL                       # paste the new database's URL
export RESTORE_DATABASE_URL
bash scripts/restore.sh FILE.dump
DATABASE_URL="$RESTORE_DATABASE_URL" pnpm exec prisma migrate status
unset RESTORE_DATABASE_URL
```

The script runs `pg_restore --no-owner --no-privileges --exit-on-error --single-transaction`,
so a failed restore leaves the target as it was. It reads the whole dump first and refuses a
damaged one. It refuses a database that already has tables (tables that belong to an
extension do not count).

`--overwrite-existing-data` replaces the objects that are also in the dump. It is for scratch
databases, not for a production database you might still need. **It does not empty the
target**: tables that are not in the dump stay, while `_prisma_migrations` goes back to the
dump's version. If the target was newer, a later `migrate deploy` then tries to create tables
that already exist and fails. If newer tables point at replaced ones, the restore itself
fails and changes nothing. Use a new database whenever you can.

Then: check row counts and sign in once, point `DATABASE_URL` at the new database, restart
the app, check `/health`. Keep the old database until you are sure.

Everything written after the dump was taken is lost, and people who deleted their data since
then are back: repeat those deletions.

## Migrations and restores

The dump contains the tables **and** `_prisma_migrations`, the list of migrations already
applied. So a restored database knows its own version.

- **Do not run `prisma migrate deploy` before the restore**: the target must be empty.
- **Same code as when the dump was taken**: nothing to do.
- **Newer code**: run `pnpm db:deploy` after the restore. It applies only the missing ones.
- **Older code than the dump**: do not. Deploy the matching or a newer version.
- Never use `prisma migrate dev` or `migrate reset` on a production database.

Take a backup immediately before every production `pnpm db:deploy`.

## Schedule and retention (suggestion)

| What | When | Keep |
|---|---|---|
| Host's automatic backup / point-in-time recovery | continuous | 7 days or more |
| `scripts/backup.sh`, encrypted, other provider | every night | 7 daily, 4 weekly, 3 monthly |
| `scripts/backup.sh` | before each migration | until the next release is fine |
| Restore drill | every 3 months and after a PostgreSQL upgrade | note the date and duration |

With nightly dumps only, up to 24 hours of data can be lost. Alert when the newest file is
older than 26 hours: nothing in this repository schedules or monitors backups yet.

**Point-in-time recovery** (Neon, Supabase, RDS and others, often on paid plans) replays the
database to any moment in its window. Use it first for mistakes such as a bad migration or a
wrong delete, because it loses minutes and not a day. It is not a replacement for the dumps:
it lives in the same account as the database, so it goes when the account is closed, locked
or compromised, and it ends with its window.

## Restore drill

1. Create two empty scratch databases (or one, when the source is a real backup).
2. Back up the source, restore into the scratch database, and run the restore again to see
   it refused.
3. Compare row counts per table; run `prisma migrate status`.
4. Drop the scratch databases and delete the dump. Write down the date and how long it took.

### Last run: 24 December 2026, locally

PostgreSQL 16.16 on one Mac. Source: `shipweekend_test_backup_drill`, migrated and filled by
`pnpm db:seed`. "contents" compares an md5 of all rows of the table. Folder shortened to
`$DUMPS`.

```
$ BACKUP_DATABASE_URL=… bash scripts/backup.sh $DUMPS
backup written: $DUMPS/shipweekend-20261223T192901Z.dump (49331 bytes, 16 tables)      0.13 s

$ RESTORE_DATABASE_URL=… bash scripts/restore.sh $DUMPS/shipweekend-20261223T192901Z.dump
restore finished into database "shipweekend_test_backup_drill_restored"                0.24 s

$ RESTORE_DATABASE_URL=… bash scripts/restore.sh $DUMPS/shipweekend-20261223T192901Z.dump
error: database "shipweekend_test_backup_drill_restored" is not empty (24 objects). Restore into a new database, or pass --overwrite-existing-data to replace its contents.
exit 1

table | source | restored | contents
Account | 0 | 0 | same
Demo | 1 | 1 | same
Idea | 8 | 8 | same
JoinRequest | 16 | 16 | same
Notification | 27 | 27 | same
ParticipationConfirmation | 18 | 18 | same
ProgressUpdate | 2 | 2 | same
RepoEvent | 4 | 4 | same
RoleSlot | 19 | 19 | same
Session | 0 | 0 | same
Task | 5 | 5 | same
Team | 8 | 8 | same
TeamMember | 19 | 19 | same
User | 11 | 11 | same
VerificationToken | 0 | 0 | same
_prisma_migrations | 4 | 4 | same
source:   46 indexes, 46 constraints
restored: 46 indexes, 46 constraints

$ prisma migrate status      → Database schema is up to date!
$ prisma migrate deploy      → No pending migrations to apply.
```

Both databases and the dump were deleted afterwards. The times say nothing about a real
database: it was 49 KB. `tests/integration/backup-restore-scripts.test.ts` repeats a small
round trip, including the overwrite flag, whenever the PostgreSQL client tools are installed.
