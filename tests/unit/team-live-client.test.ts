import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveClientTiming } from "@/config/live";
import {
  connectTeamLive,
  type ConnectOptions,
  type LiveSource,
  type LiveState,
  type PageVisibility,
} from "@/lib/team-live-client";

const V1 = "a".repeat(32);
const V2 = "b".repeat(32);
class FakeSource implements LiveSource {
  closed = false;
  private open: Array<() => void> = [];
  private error: Array<() => void> = [];
  private version: Array<(data: string) => void> = [];
  constructor(readonly url: string) {}
  onOpen(callback: () => void): void {
    this.open = [...this.open, callback];
  }
  onError(callback: () => void): void {
    this.error = [...this.error, callback];
  }
  onVersion(callback: (data: string) => void): void {
    this.version = [...this.version, callback];
  }
  isClosed(): boolean {
    return this.closed;
  }
  close(): void {
    this.closed = true;
  }
  emit(data: string): void {
    for (const callback of this.version) callback(data);
  }
  fireOpen(): void {
    for (const callback of this.open) callback();
  }
  fireError(): void {
    for (const callback of this.error) callback();
  }
}

class FakeVisibility implements PageVisibility {
  hidden = false;
  private callback: (() => void) | null = null;
  isHidden(): boolean {
    return this.hidden;
  }
  subscribe(callback: () => void): () => void {
    this.callback = callback;
    return () => {
      this.callback = null;
    };
  }
  set(hidden: boolean): void {
    this.hidden = hidden;
    this.callback?.();
  }
  get subscribed(): boolean {
    return this.callback !== null;
  }
}

/** The first retry comes after 1 second, as in the app. */
const TIMING: LiveClientTiming = {
  reconnectBaseMs: 1_000,
  maxFailedStreams: 3,
  healthyStreamMs: 20_000,
  firstVersionTimeoutMs: 10_000,
  streamDeadlineMs: 65_000,
  pollIntervalMs: 10_000,
  streamRetryMs: 120_000,
};

function setup(options: { hidden?: boolean; poll?: ConnectOptions["poll"] } = {}) {
  const sources: FakeSource[] = [];
  const states: LiveState[] = [];
  const onChange = vi.fn();
  const visibility = new FakeVisibility();
  visibility.hidden = options.hidden ?? false;
  const poll = vi.fn<ConnectOptions["poll"]>(options.poll ?? (async () => V1));
  const connection = connectTeamLive({
    url: "/api/teams/t1/live",
    pollUrl: "/api/teams/t1/live/version",
    poll,
    createSource: (url) => {
      const source = new FakeSource(url);
      sources.push(source);
      return source;
    },
    visibility,
    onState: (state) => states.push(state),
    onChange,
    timing: TIMING,
  });
  const current = () => sources[sources.length - 1];
  return { sources, states, onChange, visibility, connection, current, poll };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("connectTeamLive", () => {
  it("opens one stream and says Live once it is open", () => {
    const { sources, states, current } = setup();
    expect(sources).toHaveLength(1);
    expect(current().url).toBe("/api/teams/t1/live");
    current().fireOpen();
    expect(states).toEqual(["connecting", "live"]);
  });

  it("does not refresh on the first version, refreshes on a new one, not on a repeat", () => {
    const { onChange, current } = setup();
    current().emit(V1);
    expect(onChange).not.toHaveBeenCalled();
    current().emit(V2);
    expect(onChange).toHaveBeenCalledTimes(1);
    current().emit(V2);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("ignores data that is not a version string", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { onChange, current } = setup();
    current().emit(V1);
    current().emit("<script>alert(1)</script>");
    expect(onChange).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("says Reconnecting… while the browser reconnects on its own", () => {
    const { states, current } = setup();
    current().fireOpen();
    current().fireError();
    expect(states.at(-1)).toBe("reconnecting");
  });

  it("closes while the tab is hidden and reopens when visible; a change meanwhile refreshes once", () => {
    const { sources, states, onChange, visibility, current } = setup();
    current().emit(V1);
    visibility.set(true);
    expect(sources[0].closed).toBe(true);
    expect(states.at(-1)).toBe("paused");
    visibility.set(false);
    expect(sources).toHaveLength(2);
    current().emit(V2);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("does not open while the page starts hidden", () => {
    const { sources, states } = setup({ hidden: true });
    expect(sources).toHaveLength(0);
    expect(states).toEqual(["paused"]);
  });

  it("opens a new stream later when the browser gave up (stream CLOSED)", () => {
    const { sources, states, current } = setup();
    current().close();
    current().fireError();
    expect(states.at(-1)).toBe("reconnecting");
    expect(sources).toHaveLength(1);
    vi.advanceTimersByTime(1_000);
    expect(sources).toHaveLength(2);
  });

  it("stop() closes the stream, cancels a pending retry and stops listening to visibility", () => {
    const { sources, visibility, connection, current } = setup();
    current().close();
    current().fireError();
    connection.stop();
    vi.advanceTimersByTime(10_000);
    expect(sources).toHaveLength(1);
    expect(visibility.subscribed).toBe(false);
  });

  it("stop() closes an open stream", () => {
    const { connection, current } = setup();
    const source = current();
    connection.stop();
    expect(source.closed).toBe(true);
  });
});

type Harness = ReturnType<typeof setup>;

/** Fails the current stream and waits out the longest reconnect delay. */
async function failStream({ current }: Harness): Promise<void> {
  current().fireError();
  await vi.advanceTimersByTimeAsync(TIMING.reconnectBaseMs * 2);
}

async function intoPolling(options: Parameters<typeof setup>[0] = {}): Promise<Harness> {
  const harness = setup(options);
  for (let i = 0; i < TIMING.maxFailedStreams; i++) await failStream(harness);
  return harness;
}

describe("connectTeamLive: reconnecting", () => {
  it("takes over from the browser: closes the broken stream and waits longer after each failure", async () => {
    const { sources, current } = setup();
    current().fireError();
    expect(sources[0].closed).toBe(true);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sources).toHaveLength(2);
    current().fireError();
    await vi.advanceTimersByTimeAsync(1_999);
    expect(sources).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(sources).toHaveLength(3);
  });

  it("never polls when streams end after a normal life, however many there are", async () => {
    const { sources, states, current, poll } = setup();
    for (let i = 0; i < 10; i++) {
      current().fireOpen();
      current().emit(V1);
      expect(states.at(-1)).toBe("live");
      await vi.advanceTimersByTimeAsync(50_000);
      current().fireError();
      expect(states.at(-1)).toBe("reconnecting");
      await vi.advanceTimersByTimeAsync(1_000);
    }
    expect(sources).toHaveLength(11);
    expect(poll).not.toHaveBeenCalled();
  });

  it("replaces a stream that is still open long after the server should have ended it", async () => {
    const { sources, states, current } = setup();
    current().fireOpen();
    current().emit(V1);
    await vi.advanceTimersByTimeAsync(TIMING.streamDeadlineMs);
    expect(sources[0].closed).toBe(true);
    expect(states.at(-1)).toBe("reconnecting");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sources).toHaveLength(2);
  });

  it("ignores late events of a stream it already closed", async () => {
    const { sources, states, onChange, current } = setup();
    current().emit(V1);
    current().fireError();
    await vi.advanceTimersByTimeAsync(1_000);
    const before = states.length;
    sources[0].fireOpen();
    sources[0].emit(V2);
    sources[0].fireError();
    expect(states).toHaveLength(before);
    expect(onChange).not.toHaveBeenCalled();
    expect(sources[1].closed).toBe(false);
  });
});

describe("connectTeamLive: polling", () => {
  it("polls after three streams that never worked, at once and then at the interval", async () => {
    const { sources, states, poll } = await intoPolling();
    expect(sources).toHaveLength(3);
    expect(states.at(-1)).toBe("polling");
    expect(poll).toHaveBeenCalledTimes(1);
    expect(poll.mock.calls[0][0]).toBe("/api/teams/t1/live/version");
    await vi.advanceTimersByTimeAsync(TIMING.pollIntervalMs);
    expect(poll).toHaveBeenCalledTimes(2);
  });

  it("polls after three streams that opened but were cut off early", async () => {
    const harness = setup();
    for (let i = 0; i < 3; i++) {
      harness.current().fireOpen();
      harness.current().emit(V1);
      await vi.advanceTimersByTimeAsync(TIMING.healthyStreamMs - 1);
      await failStream(harness);
    }
    expect(harness.states.at(-1)).toBe("polling");
  });

  it("polls straight away when a stream opens but delivers nothing (a proxy that holds it back)", async () => {
    const { sources, states, current } = setup();
    current().fireOpen();
    await vi.advanceTimersByTimeAsync(TIMING.firstVersionTimeoutMs);
    expect(sources[0].closed).toBe(true);
    expect(states.at(-1)).toBe("polling");
  });

  it("refreshes when a poll brings a new version, also one that changed since the last stream", async () => {
    let version = V1;
    const harness = setup({ poll: async () => version });
    harness.current().emit(V1);
    version = V2;
    for (let i = 0; i < 3; i++) await failStream(harness);
    expect(harness.onChange).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(TIMING.pollIntervalMs);
    expect(harness.onChange).toHaveBeenCalledTimes(1);
    version = V1;
    await vi.advanceTimersByTimeAsync(TIMING.pollIntervalMs);
    expect(harness.onChange).toHaveBeenCalledTimes(2);
  });

  it("says Reconnecting… while polls fail or answer nonsense, and recovers", async () => {
    let answer: () => Promise<string> = async () => Promise.reject(new Error("offline"));
    const harness = await intoPolling({ poll: () => answer() });
    expect(harness.states).not.toContain("polling");
    expect(harness.states.at(-1)).toBe("reconnecting");
    answer = async () => "<html>";
    await vi.advanceTimersByTimeAsync(TIMING.pollIntervalMs);
    expect(harness.states).not.toContain("polling");
    answer = async () => V1;
    await vi.advanceTimersByTimeAsync(TIMING.pollIntervalMs);
    expect(harness.states.at(-1)).toBe("polling");
  });

  it("retries the stream now and then, and goes back to Live once it delivers", async () => {
    const { sources, states, current, poll } = await intoPolling();
    await vi.advanceTimersByTimeAsync(TIMING.streamRetryMs);
    expect(sources).toHaveLength(4);
    current().fireOpen();
    expect(states.at(-1)).toBe("polling");
    current().emit(V1);
    expect(states.at(-1)).toBe("live");
    const polls = poll.mock.calls.length;
    await vi.advanceTimersByTimeAsync(TIMING.pollIntervalMs * 3);
    expect(poll).toHaveBeenCalledTimes(polls);
  });

  it("keeps polling while a retried stream fails, and tries again later", async () => {
    const { sources, states, current, poll } = await intoPolling();
    await vi.advanceTimersByTimeAsync(TIMING.streamRetryMs);
    current().fireError();
    expect(states.at(-1)).toBe("polling");
    const polls = poll.mock.calls.length;
    await vi.advanceTimersByTimeAsync(TIMING.streamRetryMs);
    expect(sources).toHaveLength(5);
    expect(poll.mock.calls.length).toBeGreaterThan(polls);
  });

  it("goes back to polling at once when a retried stream is cut off early again", async () => {
    const { states, current } = await intoPolling();
    await vi.advanceTimersByTimeAsync(TIMING.streamRetryMs);
    current().emit(V1);
    await vi.advanceTimersByTimeAsync(5_000);
    current().fireError();
    await vi.advanceTimersByTimeAsync(0);
    expect(states.at(-1)).toBe("polling");
  });

  it("sends nothing while the tab is hidden and polls at once when it is visible again", async () => {
    const { sources, states, visibility, poll } = await intoPolling();
    visibility.set(true);
    expect(states.at(-1)).toBe("paused");
    const polls = poll.mock.calls.length;
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(poll).toHaveBeenCalledTimes(polls);
    expect(sources).toHaveLength(3);
    visibility.set(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(poll).toHaveBeenCalledTimes(polls + 1);
    expect(states.at(-1)).toBe("polling");
  });

  it("aborts a running poll when stopped and ignores its late answer", async () => {
    let answer: (version: string) => void = () => {};
    const harness = await intoPolling({ poll: () => new Promise<string>((resolve) => (answer = resolve)) });
    const signal = harness.poll.mock.calls[0][1];
    harness.connection.stop();
    expect(signal.aborted).toBe(true);
    const before = harness.states.length;
    answer(V2);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(harness.states).toHaveLength(before);
    expect(harness.poll).toHaveBeenCalledTimes(1);
    expect(harness.sources).toHaveLength(3);
  });
});
