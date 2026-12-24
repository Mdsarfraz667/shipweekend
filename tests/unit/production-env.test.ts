import { describe, expect, it } from "vitest";
import { assertProductionEnv, productionEnvProblems } from "@/config/production-env";

const GOOD = {
  DATABASE_URL: "postgresql://bob:hunter2@db.example.com:5432/shipweekend?sslmode=verify-full",
  AUTH_SECRET: "k".repeat(44),
  AUTH_URL: "https://shipweekend.example.com",
  AUTH_GITHUB_ID: "client-id-value",
  AUTH_GITHUB_SECRET: "client-secret-value",
} as const;

const namesOf = (env: Record<string, string | undefined>): string[] => productionEnvProblems(env).map((line) => line.split(" ")[0] ?? "");

describe("productionEnvProblems", () => {
  it("finds nothing wrong with a complete environment", () => {
    expect(productionEnvProblems(GOOD)).toEqual([]);
    expect(() => assertProductionEnv(GOOD)).not.toThrow();
  });

  it.each(Object.keys(GOOD))("reports %s when it is missing, empty or blank", (name) => {
    for (const value of [undefined, "", "   "]) expect(namesOf({ ...GOOD, [name]: value })).toEqual([name]);
  });

  it.each([
    ["AUTH_SECRET", "k".repeat(31)],
    ["AUTH_SECRET", "replace-with-a-long-random-string"],
    ["AUTH_URL", "shipweekend.example.com"],
    ["AUTH_URL", "http://shipweekend.example.com"],
    ["AUTH_URL", "http://localhost.example.com"],
    ["AUTH_URL", "ftp://localhost"],
    ["AUTH_URL", "https://shipweekend.example.com/app"],
    ["DATABASE_URL", "mysql://bob:hunter2@db.example.com/shipweekend"],
    ["DATABASE_URL", "db.example.com/shipweekend"],
    ["DATABASE_URL", "postgresql://"],
    ["DATABASE_URL", "postgresql://bob:hunter2@db.example.com:port/shipweekend"],
  ])("refuses %s=%s", (name, value) => {
    expect(namesOf({ ...GOOD, [name]: value })).toEqual([name]);
  });

  it.each([
    ["AUTH_SECRET", "k".repeat(32)],
    ["AUTH_URL", "https://shipweekend.example.com/"],
    ["AUTH_URL", "http://localhost:3000"],
    ["AUTH_URL", "http://127.0.0.1:3000"],
    ["AUTH_URL", "http://[::1]:3000"],
    ["DATABASE_URL", "postgres://bob@db.example.com/shipweekend"],
    ["DATABASE_URL", "postgresql://bob:hunter2@/shipweekend?host=/var/run/postgresql"],
    ["DATABASE_URL", "postgresql:///shipweekend"],
  ])("accepts %s=%s", (name, value) => {
    expect(productionEnvProblems({ ...GOOD, [name]: value })).toEqual([]);
  });
});

describe("assertProductionEnv", () => {
  it("names every problem in one error", () => {
    expect(() => assertProductionEnv({})).toThrow(/DATABASE_URL.*AUTH_SECRET.*AUTH_URL.*AUTH_GITHUB_ID.*AUTH_GITHUB_SECRET/);
  });

  it("never quotes a value", () => {
    const bad = { DATABASE_URL: "mysql://bob:hunter2@db", AUTH_SECRET: "short-value", AUTH_URL: "http://private.example.com/x" };
    let message = "";
    try {
      assertProductionEnv(bad);
    } catch (error) {
      message = String(error);
    }
    expect(message).toContain("AUTH_SECRET");
    expect(message).not.toMatch(/bob|hunter2|short-value|private\.example/);
  });
});
