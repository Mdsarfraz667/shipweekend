import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ensureDatabase } from "../setup/database";
import { databaseName } from "../setup/isolation";
import { resetDb } from "../setup/reset-db";
import { createIdeaWithTeam, createUser } from "../factories";

const SOURCE_URL = process.env.DATABASE_URL!;
/** Scratch database of this file only; kept between runs like the other test databases. */
const TARGET_NAME = `${databaseName(SOURCE_URL)}_restore_check`;
/** One dump and three restores in child processes: slow on a busy machine. */
const ROUND_TRIP_TIMEOUT_MS = 60_000;
const BAD_URL = "postgresql://someone:p%40ss-not-real@localhost:1/nowhere";

function urlOf(name: string): string {
  const url = new URL(SOURCE_URL);
  url.pathname = `/${name}`;
  return url.toString();
}

function run(script: "backup" | "restore", args: string[], url = "", searchPath = process.env.PATH) {
  const name = script === "backup" ? "BACKUP_DATABASE_URL" : "RESTORE_DATABASE_URL";
  const result = spawnSync("bash", [`scripts/${script}.sh`, ...args], { env: { ...process.env, PATH: searchPath, [name]: url }, encoding: "utf8" });
  return { code: result.status, output: `${result.stdout}${result.stderr}` };
}

/** Fails with the script's own output, so a CI log shows the cause. */
function expectSuccess(result: ReturnType<typeof run>): void {
  if (result.code !== 0) throw new Error(`script exited with ${result.code}:\n${result.output.replaceAll(SOURCE_URL, "[url]")}`);
}

const hasPgTools = ["pg_dump", "pg_restore", "psql"].every((tool) => spawnSync(tool, ["--version"]).status === 0);

let dir = "";
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "shipweekend-backup-"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

it.runIf(process.env.CI)("CI has the PostgreSQL client tools, so nothing below is skipped", () => {
  expect(hasPgTools).toBe(true);
});

describe("refusals", () => {
  it("backup refuses a missing URL, a non-PostgreSQL URL, a missing directory and the repository", () => {
    expect(run("backup", [dir]).output).toContain("BACKUP_DATABASE_URL is not set");
    const wrong = run("backup", [dir], "mysql://u:hush@host/db");
    expect(wrong.output).toContain("not a postgresql://");
    expect(wrong.output).not.toContain("hush");
    expect(run("backup", [path.join(dir, "absent")], BAD_URL).output).toContain("does not exist");
    expect(run("backup", ["docs"], BAD_URL).output).toContain("inside the repository");
  });

  it.each([
    ["an unencoded @ in the password", "postgresql://u:hush@hush2@localhost:1/db"],
    ["an unencoded / in the password", "postgresql://u:hush/x@localhost:1/db"],
    ["password= in the query", "postgresql://u@localhost:1/db?password=hush"],
    ["sslpassword= in the query", "postgresql://u:x@localhost:1/db?sslmode=require&sslpassword=hush"],
    ["an encoded parameter name", "postgresql://u@localhost:1/db?p%61ssword=hush"],
  ])("both scripts refuse %s without showing it", (_name, url) => {
    const dump = path.join(dir, "header-only");
    writeFileSync(dump, "PGDMP");
    for (const result of [run("backup", [dir], url), run("restore", [dump], url)]) {
      expect(result.code).toBe(1);
      expect(result.output).toContain("value is not shown");
      expect(result.output).not.toContain("hush");
    }
  });

  it("restore refuses a missing file, a file that is not a dump and an unknown option", () => {
    const text = path.join(dir, "notes.txt");
    writeFileSync(text, "not a dump");
    expect(run("restore", [path.join(dir, "absent.dump")], BAD_URL).output).toContain("no such file");
    expect(run("restore", [text], BAD_URL).output).toContain("not a custom-format");
    expect(run("restore", [text, "--force"], BAD_URL).output).toContain("unknown option");
  });

  it.runIf(hasPgTools)("a failed connection leaves no file behind and does not show the password", () => {
    const failed = run("backup", [dir], BAD_URL);
    expect(failed.code).not.toBe(0);
    expect(failed.output).not.toMatch(/p%40ss|p@ss/);
    expect(readdirSync(dir).filter((name) => name.includes(".dump"))).toEqual([]);
  });
});

describe.runIf(hasPgTools)("round trip", () => {
  async function query<T extends object>(database: string, sql: string): Promise<T[]> {
    const client = new Client({ connectionString: urlOf(database) });
    await client.connect();
    try {
      return (await client.query<T>(sql)).rows;
    } finally {
      await client.end();
    }
  }
  const usernames = async () =>
    (await query<{ username: string }>(TARGET_NAME, 'SELECT username FROM "User" ORDER BY username')).map((row) => row.username);

  /** Backs up the test database and returns the new file. */
  function backUp(): string {
    const target = mkdtempSync(path.join(dir, "out-"));
    expectSuccess(run("backup", [target], SOURCE_URL));
    return path.join(target, readdirSync(target)[0]!);
  }

  beforeEach(async () => {
    await resetDb();
    // Emptied, not dropped: DROP DATABASE forces a checkpoint, very slow on a busy server.
    await ensureDatabase(urlOf(TARGET_NAME));
    await query(TARGET_NAME, "DROP SCHEMA public CASCADE; CREATE SCHEMA public");
  });

  it("restores into an empty database, refuses a filled one, and overwrites only with the flag", async () => {
    const owner = await createUser({ username: "backup-ana" });
    await createIdeaWithTeam({ ownerId: owner.id });

    // An extension's own objects do not make the target "not empty".
    await query(TARGET_NAME, "CREATE EXTENSION pg_stat_statements");
    const file = backUp();
    expect(statSync(file).mode & 0o077).toBe(0);

    expectSuccess(run("restore", [file], urlOf(TARGET_NAME)));
    expect(await usernames()).toEqual(["backup-ana"]);

    const refused = run("restore", [file], urlOf(TARGET_NAME));
    expect(refused.code).toBe(1);
    expect(refused.output).toContain("is not empty");

    await query(TARGET_NAME, `UPDATE "User" SET username = 'changed-later'`);
    expectSuccess(run("restore", [file, "--overwrite-existing-data"], urlOf(TARGET_NAME)));
    expect(await usernames()).toEqual(["backup-ana"]);
  }, ROUND_TRIP_TIMEOUT_MS);

  it("refuses a dump cut off in its data, before touching the target", async () => {
    await createUser({ username: "backup-ben" });
    const whole = readFileSync(backUp());
    const cut = path.join(dir, "cut.backup");
    writeFileSync(cut, whole.subarray(0, whole.length - 60));
    // The table of contents is intact, so --list alone would accept it.
    expect(spawnSync("pg_restore", ["--list", cut]).status).toBe(0);

    const refused = run("restore", [cut, "--overwrite-existing-data"], urlOf(TARGET_NAME));
    expect(refused.code).toBe(1);
    expect(refused.output).toContain("the dump is damaged");
    expect(await query(TARGET_NAME, "SELECT 1 FROM pg_tables WHERE schemaname = 'public'")).toEqual([]);
  }, ROUND_TRIP_TIMEOUT_MS);

  it.each([
    ["backup", "pg_dump"],
    ["restore", "pg_restore"],
  ] as const)("%s refuses a %s of another major version", (script, tool) => {
    const bin = path.join(dir, `fake-${tool}`);
    mkdirSync(bin);
    writeFileSync(path.join(bin, tool), `#!/bin/sh\necho "${tool} (PostgreSQL) 99.1 (Test 99.1-1)"\n`);
    chmodSync(path.join(bin, tool), 0o755);
    const dump = path.join(dir, "header-only");
    writeFileSync(dump, "PGDMP");
    const args = script === "backup" ? [dir] : [dump];
    const refused = run(script, args, script === "backup" ? SOURCE_URL : urlOf(TARGET_NAME), `${bin}:${process.env.PATH}`);
    expect(refused.code).toBe(1);
    expect(refused.output).toMatch(new RegExp(`${tool} is version 99 but the server is version \\d+`));
  });
});
