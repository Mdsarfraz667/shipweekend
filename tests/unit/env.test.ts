import { describe, expect, it } from "vitest";
import { githubApiMode, isTestLoginEnabled, testLoginRefusal } from "@/config/env";
import { e2eDatabaseUrl, testDatabaseUrl } from "../setup/isolation";

const DEV_DB = "postgresql://user:hunter2@localhost:5432/shipweekend_dev";
const REAL_DB = "postgresql://user:hunter2@localhost:5432/shipweekend";

describe("isTestLoginEnabled", () => {
  it.each([
    { flag: "true", nodeEnv: "development", expected: true },
    { flag: "true", nodeEnv: "test", expected: true },
    { flag: "true", nodeEnv: undefined, expected: true },
    { flag: "true", nodeEnv: "production", expected: false },
    { flag: "false", nodeEnv: "development", expected: false },
    { flag: "TRUE", nodeEnv: "development", expected: false },
    { flag: "1", nodeEnv: "development", expected: false },
    { flag: undefined, nodeEnv: "development", expected: false },
    { flag: undefined, nodeEnv: "production", expected: false },
  ])("flag=$flag NODE_ENV=$nodeEnv → $expected", ({ flag, nodeEnv, expected }) => {
    expect(isTestLoginEnabled({ ENABLE_TEST_LOGIN: flag, NODE_ENV: nodeEnv, DATABASE_URL: DEV_DB })).toBe(expected);
  });

  it.each([REAL_DB, undefined, "", "not a url"])("is off in development on a database that is not a development one: %s", (url) => {
    const env = { ENABLE_TEST_LOGIN: "true", NODE_ENV: "development", DATABASE_URL: url };
    expect(isTestLoginEnabled(env)).toBe(false);
    expect(githubApiMode({ ...env, GITHUB_API_MODE: "mock" })).toBe("live");
  });

  it("does not look at AUTH_URL or the database host in development, so a phone on the LAN works", () => {
    const env = { ENABLE_TEST_LOGIN: "true", AUTH_URL: "http://192.168.1.20:3000", DATABASE_URL: "postgresql://u:p@db/app_dev" };
    expect(isTestLoginEnabled(env)).toBe(true);
  });

  it.each([
    "postgresql://postgres:postgres@localhost:5432/shipweekend_dev",
    e2eDatabaseUrl("postgresql://postgres:postgres@localhost:5432/shipweekend_test", "/r/weekend-dev"),
    e2eDatabaseUrl("postgresql://postgres:postgres@localhost:5432/shipweekend_test", "/r/.worktrees/prodtest"),
    testDatabaseUrl("postgresql://postgres:postgres@localhost:5432/shipweekend_test", "/r/.worktrees/prodtest"),
  ])("stays on for the databases this project documents and creates: %s", (url) => {
    expect(isTestLoginEnabled({ ENABLE_TEST_LOGIN: "true", DATABASE_URL: url })).toBe(true);
  });
});

describe("testLoginRefusal", () => {
  const env = { ENABLE_TEST_LOGIN: "true", DATABASE_URL: REAL_DB };

  it("names the reason without the connection string", () => {
    expect(testLoginRefusal(env, "development")).toContain('"shipweekend"');
    expect(testLoginRefusal(env, "development")).not.toMatch(/hunter2|localhost/);
  });

  it("is silent when the sign-in works, was not asked for, or cannot exist in this build", () => {
    expect(testLoginRefusal({ ...env, DATABASE_URL: DEV_DB }, "development")).toBeNull();
    expect(testLoginRefusal({ DATABASE_URL: REAL_DB }, "development")).toBeNull();
    expect(testLoginRefusal(env, "production")).toBeNull();
  });
});

describe("githubApiMode", () => {
  it("honours mock outside production only", () => {
    expect(githubApiMode({ GITHUB_API_MODE: "mock", NODE_ENV: "development", DATABASE_URL: DEV_DB })).toBe("mock");
    expect(githubApiMode({ GITHUB_API_MODE: "mock", NODE_ENV: "production", DATABASE_URL: DEV_DB })).toBe("live");
    expect(githubApiMode({ GITHUB_API_MODE: "live", NODE_ENV: "development", DATABASE_URL: DEV_DB })).toBe("live");
    expect(githubApiMode({})).toBe("live");
  });
});
