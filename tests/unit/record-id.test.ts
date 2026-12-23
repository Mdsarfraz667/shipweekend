import { describe, expect, it } from "vitest";
import { isPlausibleId } from "@/lib/record-id";

describe("isPlausibleId", () => {
  it.each([
    ["a cuid from Prisma", "cmy0ig7r70023wc0kuuqmgpkx"],
    ["a seeded e2e id", "e2e_3f2b8c1e-5d4a-4f6b-9a7c-0123456789ab"],
    ["a well-formed id that is unknown", "does-not-exist"],
    ["the longest accepted id", "a".repeat(64)],
  ])("accepts %s", (_label, id) => {
    expect(isPlausibleId(id)).toBe(true);
  });

  it.each([
    ["an empty string", ""],
    ["a NUL byte", "\0"],
    ["a NUL byte inside a real-looking id", "cmy0ig7r7\u0000wc0kuuqmgpkx"],
    ["one character too many", "a".repeat(65)],
    ["a dot and a space", "a.b c"],
    ["a quote", "x'y"],
    ["a slash", "a/b"],
    ["a non-ASCII letter", "é"],
    ["a trailing newline", "abc\n"],
  ])("rejects %s", (_label, id) => {
    expect(isPlausibleId(id)).toBe(false);
  });
});
