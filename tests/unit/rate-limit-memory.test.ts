import { afterEach, describe, expect, it, vi } from "vitest";
import { createBlockedKeys } from "@/server/rate-limit/blocked-keys";
import { addressSubject } from "@/server/rate-limit/client-subject";
import { createRuleLog } from "@/server/rate-limit/rule-log";

const START = Date.parse("2026-01-07T12:00:00.000Z");
const at = (seconds: number) => new Date(START + seconds * 1000);

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("createBlockedKeys", () => {
  it("remembers a key until its window ends", () => {
    const blocked = createBlockedKeys();
    blocked.block("a", at(60));
    expect(blocked.secondsLeft("a", at(20))).toBe(40);
    expect(blocked.secondsLeft("b", at(20))).toBeNull();
    expect(blocked.secondsLeft("a", at(60))).toBeNull();
    expect(blocked.size()).toBe(0);
  });

  it("never holds more than its maximum of keys", () => {
    const blocked = createBlockedKeys(2);
    for (const key of ["a", "b", "c"]) blocked.block(key, at(60));
    expect(blocked.size()).toBe(2);
    expect(blocked.secondsLeft("a", at(0))).toBeNull();
    expect(blocked.secondsLeft("c", at(0))).toBe(60);
  });
});

describe("createRuleLog", () => {
  it("writes one line per rule and message each interval, with the number left out", () => {
    vi.useFakeTimers({ now: START });
    vi.stubEnv("NODE_ENV", "production");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const log = createRuleLog(60_000);

    for (let i = 0; i < 4; i++) log.write("warn", "refusing calls", "webhook");
    log.write("warn", "refusing calls", "post-idea");
    vi.advanceTimersByTime(60_000);
    log.write("warn", "refusing calls", "webhook");

    const fields = warn.mock.calls.map(([line]) => JSON.parse(String(line)).fields as unknown);
    expect(fields).toEqual([
      { rule: "webhook", skipped: 0 },
      { rule: "post-idea", skipped: 0 },
      { rule: "webhook", skipped: 3 },
    ]);
  });
});

describe("addressSubject", () => {
  it("is stable for one AUTH_SECRET, differs per address and secret, and hides the address", () => {
    vi.stubEnv("AUTH_SECRET", "unit-test-placeholder-secret-one");
    const subject = addressSubject("203.0.113.7");
    expect(subject).toMatch(/^[0-9a-f]{32}$/);
    expect(addressSubject("203.0.113.7")).toBe(subject);
    expect(addressSubject("203.0.113.8")).not.toBe(subject);
    vi.stubEnv("AUTH_SECRET", "unit-test-placeholder-secret-two");
    expect(addressSubject("203.0.113.7")).not.toBe(subject);
  });
});
