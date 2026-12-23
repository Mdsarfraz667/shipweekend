import { afterEach, describe, expect, it, vi } from "vitest";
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
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("logs a readable preview, one log line per line, but never the full address", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    await createConsoleSender().send({ ...MESSAGE, text: "First line\n\nSecond line" });
    const lines = info.mock.calls.map(([line]) => String(line));
    expect(lines.every((line) => line.includes("INFO [email] "))).toBe(true);
    expect(lines.map((line) => line.split("[email] ")[1])).toEqual([
      "preview only, not sent",
      "To: a***@example.test",
      "Subject: Hello",
      "| First line",
      "|",
      "| Second line",
    ]);
    expect(lines.join("\n")).not.toContain("ana.long");
  });

  it("refuses to run in production, and writes nothing", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const sinks = (["debug", "info", "warn", "error"] as const).map((level) => vi.spyOn(console, level));
    await expect(createConsoleSender().send(MESSAGE)).rejects.toThrow("production");
    for (const sink of sinks) expect(sink).not.toHaveBeenCalled();
  });

  it("masks addresses", () => {
    expect(maskAddress("ana@example.test")).toBe("a***@example.test");
    expect(maskAddress("broken")).toBe("***");
  });
});
