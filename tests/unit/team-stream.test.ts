import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveStreamLimits } from "@/config/live";
import { createTeamLiveStream } from "@/server/live/team-stream";

const LIMITS: LiveStreamLimits = { checkIntervalMs: 1_000, heartbeatMs: 500, maxDurationMs: 60_000, retryMs: 1_000 };

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function open() {
  const onRelease = vi.fn();
  const loadVersion = vi.fn(async () => "a".repeat(32));
  const signal = new AbortController().signal;
  const stream = createTeamLiveStream({
    firstVersion: "a".repeat(32),
    loadVersion,
    limits: LIMITS,
    signal,
    onError: vi.fn(),
    onRelease,
  });
  return { onRelease, loadVersion, stream };
}

const breakWrites = () =>
  vi.spyOn(ReadableStreamDefaultController.prototype, "enqueue").mockImplementation(() => {
    throw new TypeError("Invalid state: Controller is already closed");
  });

describe("createTeamLiveStream: a failed write", () => {
  it("releases once, ends the body and stops all timers when a later write fails", async () => {
    const { onRelease, loadVersion, stream } = open();
    expect(onRelease).not.toHaveBeenCalled();
    breakWrites();
    await vi.advanceTimersByTimeAsync(LIMITS.heartbeatMs);
    expect(onRelease).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(LIMITS.maxDurationMs);
    expect(onRelease).toHaveBeenCalledTimes(1);
    expect(loadVersion).not.toHaveBeenCalled();
    const reader = stream.getReader();
    await reader.read(); // retry line
    await reader.read(); // first version
    expect((await reader.read()).done).toBe(true);
  });

  it("releases when the very first write fails", () => {
    breakWrites();
    const { onRelease } = open();
    expect(onRelease).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
