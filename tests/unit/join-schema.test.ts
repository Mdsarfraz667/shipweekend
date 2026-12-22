import { describe, expect, it } from "vitest";
import { JOIN_LIMITS } from "@/config/join";
import { requestToJoinSchema } from "@/server/services/join-requests";

describe("requestToJoinSchema", () => {
  const base = { ideaId: "idea_1", roleSlotId: "slot_1" };

  it("accepts a message of exactly the maximum length", () => {
    const message = "a".repeat(JOIN_LIMITS.messageMaxLength);
    expect(requestToJoinSchema.parse({ ...base, message }).message).toBe(message);
  });

  it("rejects a message one character over the maximum", () => {
    const result = requestToJoinSchema.safeParse({ ...base, message: "a".repeat(JOIN_LIMITS.messageMaxLength + 1) });
    expect(result.success).toBe(false);
  });

  it.each([undefined, null, "", "   "])("turns %j into no message", (message) => {
    expect(requestToJoinSchema.parse({ ...base, message }).message).toBeNull();
  });

  it("trims ids and requires a role", () => {
    expect(requestToJoinSchema.parse({ ideaId: " idea_1 ", roleSlotId: " slot_1 " })).toMatchObject(base);
    expect(requestToJoinSchema.safeParse({ ideaId: "idea_1", roleSlotId: "  " }).success).toBe(false);
    expect(requestToJoinSchema.safeParse({ ideaId: "idea_1" }).success).toBe(false);
  });

  it("rejects non-string ids and over-long ids", () => {
    expect(requestToJoinSchema.safeParse({ ideaId: 42, roleSlotId: "slot_1" }).success).toBe(false);
    expect(requestToJoinSchema.safeParse({ ideaId: "x".repeat(65), roleSlotId: "slot_1" }).success).toBe(false);
  });
});
