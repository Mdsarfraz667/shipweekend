import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectTeamLive, type LiveSource, type LiveState, type PageVisibility } from "@/lib/team-live-client";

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

function setup(options: { hidden?: boolean } = {}) {
  const sources: FakeSource[] = [];
  const states: LiveState[] = [];
  const onChange = vi.fn();
  const visibility = new FakeVisibility();
  visibility.hidden = options.hidden ?? false;
  const connection = connectTeamLive({
    url: "/api/teams/t1/live",
    createSource: (url) => {
      const source = new FakeSource(url);
      sources.push(source);
      return source;
    },
    visibility,
    onState: (state) => states.push(state),
    onChange,
    closedRetryMs: 1_000,
  });
  const current = () => sources[sources.length - 1];
  return { sources, states, onChange, visibility, connection, current };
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
