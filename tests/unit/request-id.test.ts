import { describe, expect, it } from "vitest";
import { requestIdOf } from "@/lib/request-id";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const withId = (id?: string) => new Request("http://localhost/", { headers: id === undefined ? {} : { "x-request-id": id } });

describe("requestIdOf", () => {
  it("reuses a well-formed id set by the proxy or host", () => {
    expect(requestIdOf(withId("fra1::abcde-123456"))).toBe("fra1::abcde-123456");
  });

  it.each([undefined, "", "short", "x".repeat(101), "has space inside", '{"a":"injected"}'])("makes a new id for %j", (id) => {
    expect(requestIdOf(withId(id))).toMatch(UUID);
  });
});
