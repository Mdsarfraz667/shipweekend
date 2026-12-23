import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD, PHASE_PRODUCTION_SERVER } from "next/constants";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildKindFor, e2eEnvProblem, parseBuildKind } from "@/config/e2e-build";
import { githubApiMode, isTestLoginEnabled } from "@/config/env";
import { databaseNameFromUrl, isDevDatabaseName, isLoopbackDatabase } from "@/config/test-database";
import nextConfig from "../../next.config";

const SAFE_ENV = {
  ENABLE_TEST_LOGIN: "true",
  GITHUB_API_MODE: "mock",
  NODE_ENV: "production",
  DATABASE_URL: "postgresql://user:pw@localhost:5432/shipweekend_test_e2e",
  AUTH_URL: "http://localhost:3001",
} as const;

/** Everything a deployer could set at runtime to try to switch the test features on. */
const HOSTILE_ENV = { ...SAFE_ENV, NODE_ENV: "development", E2E_BUILD: "true", APP_BUILD_KIND: "e2e" } as const;

describe("a normal production build", () => {
  it("never enables the test sign-in or mock GitHub, whatever the environment says", () => {
    expect(isTestLoginEnabled(HOSTILE_ENV, "production")).toBe(false);
    expect(githubApiMode(HOSTILE_ENV, "production")).toBe("live");
  });

  it("is what any unknown or missing build-time value means", () => {
    for (const raw of [undefined, "", "E2E", "true", "dev", "production"]) {
      expect(parseBuildKind(raw)).toBe("production");
    }
    expect(parseBuildKind("e2e")).toBe("e2e");
    expect(parseBuildKind("development")).toBe("development");
  });
});

describe("an e2e build", () => {
  it("enables both on a test database and a local URL", () => {
    expect(isTestLoginEnabled(SAFE_ENV, "e2e")).toBe(true);
    expect(githubApiMode(SAFE_ENV, "e2e")).toBe("mock");
  });

  it("still needs the explicit switches", () => {
    expect(isTestLoginEnabled({ ...SAFE_ENV, ENABLE_TEST_LOGIN: undefined }, "e2e")).toBe(false);
    expect(githubApiMode({ ...SAFE_ENV, GITHUB_API_MODE: undefined }, "e2e")).toBe("live");
  });

  it.each([
    ["a real database name", { DATABASE_URL: "postgresql://u:p@localhost/shipweekend" }],
    ["no database", { DATABASE_URL: undefined }],
    ["an unparseable database URL", { DATABASE_URL: "not a url" }],
    ["test only in the host or query", { DATABASE_URL: "postgresql://u:p@test/shipweekend?x=/test" }],
    ["a socket URL whose real name is in the query", { DATABASE_URL: "socket:/var/run/app_dev?db=shipweekend" }],
    ["a host in the query", { DATABASE_URL: "postgresql://u:p@localhost/a_test?host=realdb.example" }],
    ["a port in the query", { DATABASE_URL: "postgresql://u:p@localhost/a_test?port=6432" }],
    ["a remote database server", { DATABASE_URL: "postgresql://u:p@prod.rds.example.com:6432/shipweekend_dev?pgbouncer=true" }],
    ["no database host (the driver then uses PGHOST)", { DATABASE_URL: "postgresql:///shipweekend_test" }],
    ["a public host", { AUTH_URL: "https://shipweekend.example.com" }],
    ["a look-alike host", { AUTH_URL: "http://localhost.example.com" }],
    ["localhost as the user name", { AUTH_URL: "http://localhost@example.com" }],
    ["no app URL", { AUTH_URL: undefined }],
  ])("refuses %s", (_name, override) => {
    const env = { ...SAFE_ENV, ...override };
    expect(e2eEnvProblem(env)).not.toBeNull();
    expect(isTestLoginEnabled(env, "e2e")).toBe(false);
    expect(githubApiMode(env, "e2e")).toBe("live");
  });

  it("accepts 127.0.0.1 and never puts credentials in the message", () => {
    expect(e2eEnvProblem({ ...SAFE_ENV, AUTH_URL: "http://127.0.0.1:3001" })).toBeNull();
    expect(e2eEnvProblem({ ...SAFE_ENV, DATABASE_URL: "postgresql://bob:hunter2@h/prod" })).not.toMatch(/bob|hunter2/);
  });
});

describe("database name rule (shared with the seed)", () => {
  it.each([
    ["shipweekend_dev", true],
    ["shipweekend_test_e2e_prodtest", true],
    ["local-shipweekend", true],
    ["shipweekend", false],
    ["latest", false],
    ["devops_db", false],
    ["", false],
  ])("%s → %s", (name, expected) => {
    expect(isDevDatabaseName(name)).toBe(expected);
  });

  it("reads the name from the URL path only", () => {
    expect(databaseNameFromUrl("postgresql://u:p@h:5432/my_db?schema=test")).toBe("my_db");
    expect(databaseNameFromUrl("postgresql://u:p@h:5432")).toBe("");
    expect(databaseNameFromUrl(undefined)).toBeNull();
  });

  it.each([
    "socket:/var/run/app_dev?db=shipweekend",
    "postgresql://u:p@h/a_test?host=realdb.example",
    "postgresql://u:p@h/a_test?HOST=realdb.example",
    "mysql://u:p@h/a_test",
  ])("does not trust a name the driver may not use: %s", (url) => {
    expect(databaseNameFromUrl(url)).toBeNull();
  });

  it("accepts the loopback forms of the database host", () => {
    for (const host of ["localhost:5432", "127.0.0.1", "[::1]:5432"]) {
      expect(isLoopbackDatabase(`postgres://u:p@${host}/a_test`)).toBe(true);
    }
    expect(isLoopbackDatabase("postgres://u:p@localhost.example.com/a_test")).toBe(false);
  });
});

describe("next.config", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("picks the build kind from the phase, and e2e only from E2E_BUILD=true", () => {
    expect(buildKindFor(PHASE_DEVELOPMENT_SERVER, { E2E_BUILD: "true" })).toBe("development");
    expect(buildKindFor(PHASE_PRODUCTION_BUILD, {})).toBe("production");
    expect(buildKindFor(PHASE_PRODUCTION_BUILD, { E2E_BUILD: "", APP_BUILD_KIND: "e2e" })).toBe("production");
    expect(buildKindFor(PHASE_PRODUCTION_BUILD, { E2E_BUILD: "true" })).toBe("e2e");
  });

  it("compiles a normal build as production into the default directory", () => {
    vi.stubEnv("E2E_BUILD", "");
    vi.stubEnv("APP_BUILD_KIND", "e2e");
    vi.stubEnv("NODE_ENV", "development");
    const config = nextConfig(PHASE_PRODUCTION_BUILD);
    expect(config.env).toEqual({ APP_BUILD_KIND: "production" });
    expect(config.distDir).toBe(".next");
    expect(config.typescript?.tsconfigPath).toBe("tsconfig.json");
  });

  it("puts an e2e build in its own directory", () => {
    vi.stubEnv("E2E_BUILD", "true");
    vi.stubEnv("DATABASE_URL", SAFE_ENV.DATABASE_URL);
    vi.stubEnv("AUTH_URL", SAFE_ENV.AUTH_URL);
    const config = nextConfig(PHASE_PRODUCTION_BUILD);
    expect(config.env).toEqual({ APP_BUILD_KIND: "e2e" });
    expect(config.distDir).toBe(".next-e2e");
    expect(config.typescript?.tsconfigPath).toBe("tsconfig.e2e.json");
  });

  it.each([PHASE_PRODUCTION_BUILD, PHASE_PRODUCTION_SERVER])("refuses %s of an e2e build on a real deployment", (phase) => {
    vi.stubEnv("E2E_BUILD", "true");
    vi.stubEnv("DATABASE_URL", "postgresql://u:p@db.internal/shipweekend");
    vi.stubEnv("AUTH_URL", "https://shipweekend.example.com");
    expect(() => nextConfig(phase)).toThrow(/E2E_BUILD/);
  });
});
