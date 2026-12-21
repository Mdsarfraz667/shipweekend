import { describe, expect, it } from "vitest";
import { safeCallbackUrl } from "@/lib/safe-redirect";

describe("safeCallbackUrl", () => {
  it.each([
    ["/settings/profile", "/settings/profile"],
    ["/ideas?page=2&skill=go", "/ideas?page=2&skill=go"],
    ["/ideas#top", "/ideas#top"],
    ["/", "/"],
  ])("keeps same-origin path %s", (input, expected) => {
    expect(safeCallbackUrl(input)).toBe(expected);
  });

  it.each([
    "https://evil.example.com/",
    "http://localhost:3000/settings",
    "//evil.example.com",
    "/\\evil.example.com",
    "\\\\evil.example.com",
    "javascript:alert(1)",
    "evil.example.com",
    "/\tevil",
    "",
    " /ideas",
  ])("rejects %s", (input) => {
    expect(safeCallbackUrl(input)).toBe("/");
  });

  it("rejects non-strings and uses the fallback", () => {
    expect(safeCallbackUrl(undefined)).toBe("/");
    expect(safeCallbackUrl(["/a"], "/home")).toBe("/home");
    expect(safeCallbackUrl(null, "/ideas")).toBe("/ideas");
  });
});
