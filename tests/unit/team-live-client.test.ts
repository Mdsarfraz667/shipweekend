import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveClientTiming } from "@/config/live";
import {
  browserLivePoll,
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
  rolloverGraceMs: 3_000,
  jitterRatio: 0.2,
};

/** The middle of the jitter band: every delay is exactly the configured one. */
const NO_JITTER = () => 0.5;

function setup(options: { hidden?: boolean; poll?: ConnectOptions["poll"]; random?: () => number } = {}) {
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
    random: options.random ?? NO_JITTER,
  });
  const current = () => sources[sources.length - 1];
  return { sources, states, onChange, visibility, connection, current, poll };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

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
      await vi.advanceTimersByTimeAsync(1_000);
    }
    expect(sources).toHaveLength(11);
    // A normal rollover is not news: the line never left "Live" (D-029).
    expect(states).not.toContain("reconnecting");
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
    vi.spyOn(console, "warn").mockImplementation(() => {});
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

describe("connectTeamLive: a normal rollover stays Live", () => {
  /** A stream that lived its full life has just ended. */
  async function afterHealthyStream(): Promise<Harness> {
    const harness = setup();
    harness.current().fireOpen();
    harness.current().emit(V1);
    await vi.advanceTimersByTimeAsync(50_000);
    harness.current().fireError();
    return harness;
  }

  it("says Reconnecting… as soon as the next stream fails", async () => {
    const { states, current } = await afterHealthyStream();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(states.at(-1)).toBe("live");
    current().fireError();
    expect(states.at(-1)).toBe("reconnecting");
  });

  it("says Reconnecting… when the next stream has not opened after the grace period", async () => {
    const { states, current } = await afterHealthyStream();
    await vi.advanceTimersByTimeAsync(TIMING.rolloverGraceMs - 1);
    expect(states.at(-1)).toBe("live");
    await vi.advanceTimersByTimeAsync(1);
    expect(states.at(-1)).toBe("reconnecting");
    current().fireOpen();
    expect(states.at(-1)).toBe("live");
  });

  it("stays paused when the tab is hidden during the grace period", async () => {
    const { states, visibility } = await afterHealthyStream();
    visibility.set(true);
    await vi.advanceTimersByTimeAsync(TIMING.rolloverGraceMs * 2);
    expect(states.at(-1)).toBe("paused");
  });
});

describe("connectTeamLive: hiding and showing the tab", () => {
  it("opens a stream, not polling, when a stream that recovered was healthy before the tab was hidden", async () => {
    const { sources, states, visibility, current, poll } = await intoPolling();
    await vi.advanceTimersByTimeAsync(TIMING.streamRetryMs);
    current().fireOpen();
    current().emit(V1);
    await vi.advanceTimersByTimeAsync(TIMING.healthyStreamMs);
    const polls = poll.mock.calls.length;
    visibility.set(true);
    visibility.set(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(sources).toHaveLength(5);
    expect(poll).toHaveBeenCalledTimes(polls);
    current().fireOpen();
    expect(states.at(-1)).toBe("live");
  });

  it("keeps the time of the next stream retry", async () => {
    const { sources, visibility } = await intoPolling();
    for (let i = 0; i < 3; i++) {
      await vi.advanceTimersByTimeAsync(30_000);
      visibility.set(true);
      visibility.set(false);
    }
    expect(sources).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(TIMING.streamRetryMs - 90_000);
    expect(sources).toHaveLength(4);
  });

  it("tries a stream again at once when the tab was hidden in the middle of a retry", async () => {
    const { sources, visibility } = await intoPolling();
    await vi.advanceTimersByTimeAsync(TIMING.streamRetryMs);
    expect(sources).toHaveLength(4);
    visibility.set(true);
    visibility.set(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(sources).toHaveLength(5);
  });
});

describe("connectTeamLive: jitter", () => {
  // Just under 1, as Math.random never returns 1.
  it.each([
    { random: 0, factor: 0.8 },
    { random: 0.25, factor: 0.9 },
    { random: 0.999999, factor: 1.2 },
  ])("spreads reconnects, polls and stream retries (random $random → ×$factor)", async ({ random, factor }) => {
    const { sources, current, poll } = setup({ random: () => random });
    /** Nothing before `base × factor`, something right after it. */
    const expectAfter = async (base: number, count: () => number) => {
      const before = count();
      await vi.advanceTimersByTimeAsync(base * factor - 5);
      expect(count()).toBe(before);
      await vi.advanceTimersByTimeAsync(10);
      expect(count()).toBe(before + 1);
    };
    const streams = () => sources.length;
    current().fireError();
    await expectAfter(TIMING.reconnectBaseMs, streams);
    current().fireError();
    await expectAfter(TIMING.reconnectBaseMs * 2, streams);
    current().fireError();
    await expectAfter(TIMING.pollIntervalMs, () => poll.mock.calls.length);
    await expectAfter(TIMING.streamRetryMs - (TIMING.pollIntervalMs * factor + 5) / factor, streams);
  });
});

describe("connectTeamLive: reporting failed polls", () => {
  it("names the error once per outage, not on every poll", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let working = false;
    const poll = async () => (working ? V1 : Promise.reject(new TypeError("secret detail")));
    await intoPolling({ poll });
    await vi.advanceTimersByTimeAsync(TIMING.pollIntervalMs * 3);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0].join(" ")).toContain("TypeError");
    expect(warn.mock.calls[0].join(" ")).not.toContain("secret detail");
    working = true;
    await vi.advanceTimersByTimeAsync(TIMING.pollIntervalMs);
    working = false;
    await vi.advanceTimersByTimeAsync(TIMING.pollIntervalMs * 2);
    expect(warn).toHaveBeenCalledTimes(2);
  });
});

describe("connectTeamLive: rate limited polls (429)", () => {
  it("waits for the next normal poll, reports once and recovers", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let limited = true;
    const fetchMock = vi.fn(async () =>
      limited
        ? Response.json({ error: "Too many requests." }, { status: 429, headers: { "Retry-After": "30" } })
        : Response.json({ version: V1 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    try {
      const { states } = await intoPolling({ poll: browserLivePoll });
      await vi.advanceTimersByTimeAsync(0);
      const first = fetchMock.mock.calls.length;
      // Exactly one request per interval: a refusal neither speeds polling up nor stops it.
      for (let i = 1; i <= 3; i++) {
        await vi.advanceTimersByTimeAsync(TIMING.pollIntervalMs);
        expect(fetchMock).toHaveBeenCalledTimes(first + i);
      }
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0].join(" ")).toContain("HttpStatus429");

      limited = false;
      await vi.advanceTimersByTimeAsync(TIMING.pollIntervalMs);
      expect(states.at(-1)).toBe("polling");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
