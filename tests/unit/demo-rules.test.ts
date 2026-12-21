import { describe, expect, it } from "vitest";
import { DEMO_GALLERY_MAX_PAGE, isAllowedDemoUrl, parsePageParam, truncateText } from "@/config/demos";
import { demoEditability } from "@/server/services/demos";

describe("isAllowedDemoUrl", () => {
  it.each([
    "https://example.com",
    "https://sub.example.co.uk/path?q=1#x",
    "https://localhost:8443/",
  ])("accepts %s", (url) => expect(isAllowedDemoUrl(url)).toBe(true));

  it.each([
    "",
    "http://example.com",
    "javascript:alert(1)",
    "JAVASCRIPT:alert(1)",
    "data:image/png;base64,AAAA",
    "ftp://example.com",
    "//example.com",
    "https://",
    "https://user:pw@example.com",
    " https://example.com",
    "example.com",
    `https://example.com/${"a".repeat(300)}`,
  ])("rejects %j", (url) => expect(isAllowedDemoUrl(url)).toBe(false));
});

describe("parsePageParam", () => {
  it.each([
    [undefined, 1],
    ["1", 1],
    ["3", 3],
    [["4", "5"], 4],
    ["0", 1],
    ["-2", 1],
    ["1.5", 1],
    ["abc", 1],
    ["", 1],
    ["1e3", 1],
    ["9999999", 1],
    ["999999", DEMO_GALLERY_MAX_PAGE],
  ] as const)("%j → %d", (value, expected) => {
    expect(parsePageParam(value as string | string[] | undefined)).toBe(expected);
  });
});

describe("truncateText", () => {
  it("keeps short text and collapses whitespace", () => {
    expect(truncateText("  hello\n\nworld ", 50)).toBe("hello world");
  });
  it("cuts on a word boundary with an ellipsis", () => {
    const out = truncateText("one two three four five six", 15);
    expect(out.length).toBeLessThanOrEqual(15);
    expect(out).toBe("one two three…");
  });
});

describe("demoEditability", () => {
  const weekendDate = new Date("2026-01-10T00:00:00.000Z");
  const before = new Date("2026-01-11T23:59:59.999Z");
  const close = new Date("2026-01-12T00:00:00.000Z");

  it("edit for a member of a started or shipped team before the close", () => {
    expect(demoEditability({ isMember: true, status: "STARTED", weekendDate, now: before })).toBe("edit");
    expect(demoEditability({ isMember: true, status: "SHIPPED", weekendDate, now: before })).toBe("edit");
  });
  it("not-member wins over every other reason", () => {
    expect(demoEditability({ isMember: false, status: "FORMING", weekendDate, now: close })).toBe("not-member");
  });
  it("not-started for FORMING teams", () => {
    expect(demoEditability({ isMember: true, status: "FORMING", weekendDate, now: before })).toBe("not-started");
  });
  it("closed exactly at Monday 00:00 UTC", () => {
    expect(demoEditability({ isMember: true, status: "STARTED", weekendDate, now: close })).toBe("closed");
  });
});
