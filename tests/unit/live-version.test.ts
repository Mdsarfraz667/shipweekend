import { describe, expect, it } from "vitest";
import { sseComment, sseRetry, sseVersionEvent, teamLiveVersion, type TeamLiveSnapshot } from "@/lib/live-version";

const T0 = new Date("2026-01-10T09:00:00.000Z");
const T1 = new Date("2026-01-10T09:05:00.000Z");

function snapshot(overrides: Partial<TeamLiveSnapshot> = {}): TeamLiveSnapshot {
  return {
    status: "STARTED",
    goal: "post an idea",
    repoUrl: "https://github.com/acme/app",
    teamUpdatedAt: T0,
    startedAt: T0,
    shippedAt: null,
    memberCount: 2,
    members: { count: 2, newest: T0 },
    tasks: { count: 1, done: 0, newest: T0, fingerprint: "abc" },
    updates: { count: 0, newest: null },
    repoEvents: { count: 0, newest: null },
    demoUpdatedAt: null,
    ...overrides,
  };
}

describe("teamLiveVersion", () => {
  it("is stable when nothing changed (same input, new objects)", () => {
    expect(teamLiveVersion(snapshot())).toBe(teamLiveVersion(snapshot()));
  });

  it("is an opaque short hex string", () => {
    expect(teamLiveVersion(snapshot())).toMatch(/^[0-9a-f]{32}$/);
  });

  it("does not contain any of the input text", () => {
    const version = teamLiveVersion(snapshot({ goal: "secretgoal" }));
    expect(version).not.toContain("secret");
  });

  const changes: Array<[string, Partial<TeamLiveSnapshot>]> = [
    ["status", { status: "SHIPPED" }],
    ["goal", { goal: "something else" }],
    ["repository link", { repoUrl: "https://github.com/acme/other" }],
    ["team row (links, chat link)", { teamUpdatedAt: T1 }],
    ["start time", { startedAt: T1 }],
    ["ship time", { shippedAt: T1 }],
    ["member count", { memberCount: 3 }],
    ["members", { members: { count: 3, newest: T1 } }],
    ["task added", { tasks: { count: 2, done: 0, newest: T1, fingerprint: "abd" } }],
    ["task ticked", { tasks: { count: 1, done: 1, newest: T0, fingerprint: "abe" } }],
    ["task assigned", { tasks: { count: 1, done: 0, newest: T0, fingerprint: "abf" } }],
    ["update posted", { updates: { count: 1, newest: T1 } }],
    ["repo event", { repoEvents: { count: 1, newest: T1 } }],
    ["demo submitted or edited", { demoUpdatedAt: T1 }],
  ];

  it.each(changes)("changes when the %s changes", (_label, change) => {
    expect(teamLiveVersion(snapshot(change))).not.toBe(teamLiveVersion(snapshot()));
  });

  it("does not mutate its input", () => {
    const input = Object.freeze(snapshot());
    expect(() => teamLiveVersion(input)).not.toThrow();
  });
});

describe("SSE lines", () => {
  it("formats a version event", () => {
    expect(sseVersionEvent("abc123")).toBe("event: version\ndata: abc123\n\n");
  });

  it("formats a heartbeat comment", () => {
    expect(sseComment("ping")).toBe(": ping\n\n");
  });

  it("formats the retry field", () => {
    expect(sseRetry(3000)).toBe("retry: 3000\n\n");
  });

  it("refuses a version with a line break (it could start a new SSE field)", () => {
    expect(() => sseVersionEvent("a\ndata: x")).toThrow();
  });
});
