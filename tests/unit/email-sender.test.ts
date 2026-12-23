import { describe, expect, it, vi } from "vitest";
import { createConsoleSender, createEmailSender, maskAddress } from "@/server/email/sender";

const MESSAGE = { to: "ana.long@example.test", subject: "Hello", text: "Body text", headers: {} };

describe("createEmailSender", () => {
  it.each([undefined, "", "console"])("uses the console sender in development when EMAIL_PROVIDER is %j", (value) => {
    expect(createEmailSender({ NODE_ENV: "development", EMAIL_PROVIDER: value })).not.toBeNull();
  });

  it.each([undefined, "", "console", "unknown"])("has no sender in production when EMAIL_PROVIDER is %j", (value) => {
    expect(createEmailSender({ NODE_ENV: "production", EMAIL_PROVIDER: value })).toBeNull();
  });

  it("does not fall back to the console for a provider name it does not know", () => {
    expect(createEmailSender({ NODE_ENV: "development", EMAIL_PROVIDER: "resnd" })).toBeNull();
  });
});

describe("console sender", () => {
  it("prints subject and body, but never the full address", async () => {
    const write = vi.fn();
    await createConsoleSender(write).send(MESSAGE);
    const output = write.mock.calls.flat().join("\n");
    expect(output).toContain("Hello");
    expect(output).toContain("Body text");
    expect(output).toContain("a***@example.test");
    expect(output).not.toContain("ana.long");
  });

  it("masks addresses", () => {
    expect(maskAddress("ana@example.test")).toBe("a***@example.test");
    expect(maskAddress("broken")).toBe("***");
  });
});
