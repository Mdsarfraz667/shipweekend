import { describe, expect, it } from "vitest";
import {
  ROOT_E2E_PORT,
  databaseName,
  e2eDatabaseUrl,
  e2ePort,
  sanitiseName,
  stableHash,
  testDatabaseUrl,
  worktreeName,
} from "../setup/isolation";

const BASE = "postgresql://user:pw@localhost:5432/shipweekend_test?schema=public";
const ROOT = "/home/dev/weekend-dev";
const WT = "/home/dev/weekend-dev/.worktrees/Feat-Profile.2";

describe("worktreeName", () => {
  it("is null in the repository root", () => {
    expect(worktreeName(ROOT)).toBeNull();
  });
  it("finds the folder name under .worktrees, also from a subfolder", () => {
    expect(worktreeName(WT)).toBe("Feat-Profile.2");
    expect(worktreeName(`${WT}/src/app`)).toBe("Feat-Profile.2");
  });
  it("handles Windows separators", () => {
    expect(worktreeName("C:\\code\\repo\\.worktrees\\gate")).toBe("gate");
  });
  it("is null for a bare .worktrees folder", () => {
    expect(worktreeName("/repo/.worktrees")).toBeNull();
  });
});

describe("sanitiseName", () => {
  it("lowercases and replaces unsafe characters", () => {
    expect(sanitiseName("Feat-Profile.2")).toBe("feat_profile_2");
  });
  it("trims to 30 characters and never returns empty", () => {
    expect(sanitiseName("a".repeat(80))).toHaveLength(30);
    expect(sanitiseName("---")).toBe("wt");
  });
});

describe("database URLs", () => {
  it("uses TEST_DATABASE_URL unchanged in the root", () => {
    expect(databaseName(testDatabaseUrl(BASE, ROOT))).toBe("shipweekend_test");
    expect(testDatabaseUrl(BASE, ROOT)).toContain("schema=public");
  });
  it("suffixes the worktree name inside a worktree", () => {
    expect(databaseName(testDatabaseUrl(BASE, WT))).toBe("shipweekend_test_feat_profile_2");
  });
  it("gives Playwright its own database", () => {
    expect(databaseName(e2eDatabaseUrl(BASE, ROOT))).toBe("shipweekend_test_e2e");
    expect(databaseName(e2eDatabaseUrl(BASE, WT))).toBe("shipweekend_test_e2e_feat_profile_2");
  });
  it("keeps credentials and host", () => {
    const url = new URL(testDatabaseUrl(BASE, WT));
    expect(url.username).toBe("user");
    expect(url.host).toBe("localhost:5432");
  });
});

describe("e2ePort", () => {
  it("uses the default port in the root", () => {
    expect(e2ePort(ROOT)).toBe(ROOT_E2E_PORT);
  });
  it("is stable and in 3100–3899 inside a worktree", () => {
    const port = e2ePort(WT);
    expect(port).toBe(e2ePort(`${WT}/tests`));
    expect(port).toBeGreaterThanOrEqual(3100);
    expect(port).toBeLessThan(3900);
  });
  it("differs between worktrees (for these names)", () => {
    expect(e2ePort("/r/.worktrees/profile")).not.toBe(e2ePort("/r/.worktrees/gate"));
  });
  it("hash is deterministic", () => {
    expect(stableHash("profile")).toBe(stableHash("profile"));
    expect(stableHash("")).toBe(0x811c9dc5);
  });
});
