import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LIVE_POLL_TIMEOUT_MS } from "@/config/live";
import { browserLivePoll } from "@/lib/team-live-client";

const URL_PATH = "/api/teams/t1/live/version";
const VERSION = "a".repeat(32);

type FetchArgs = [string, RequestInit & { signal: AbortSignal }];
const fetchMock = vi.fn<(...args: FetchArgs) => Promise<Response>>();

/** Like the real fetch: stays open until its signal aborts, then rejects with the reason. */
const hangingFetch = (_url: string, init: FetchArgs[1]) =>
  new Promise<Response>((_resolve, reject) => {
    init.signal.addEventListener("abort", () => reject(init.signal.reason as Error));
  });

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("browserLivePoll", () => {
  it("returns the version, uncached, and leaves no timer or listener behind", async () => {
    fetchMock.mockResolvedValue(Response.json({ version: VERSION }));
    const outer = new AbortController();
    const removed = vi.spyOn(outer.signal, "removeEventListener");
    await expect(browserLivePoll(URL_PATH, outer.signal)).resolves.toBe(VERSION);
    expect(fetchMock.mock.calls[0][0]).toBe(URL_PATH);
    expect(fetchMock.mock.calls[0][1].cache).toBe("no-store");
    expect(vi.getTimerCount()).toBe(0);
    expect(removed).toHaveBeenCalledTimes(1);
  });

  it("works in browsers without AbortSignal.any (Next.js supports Chrome 111, Safari 16.4)", async () => {
    vi.stubGlobal("AbortSignal", { ...AbortSignal, any: undefined, timeout: undefined });
    fetchMock.mockResolvedValue(Response.json({ version: VERSION }));
    await expect(browserLivePoll(URL_PATH, new AbortController().signal)).resolves.toBe(VERSION);
  });

  it("rejects on an error status and names the status", async () => {
    fetchMock.mockResolvedValue(Response.json({ error: "Internal error." }, { status: 500 }));
    await expect(browserLivePoll(URL_PATH, new AbortController().signal)).rejects.toMatchObject({ name: "HttpStatus500" });
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ["not JSON", () => new Response("<html>")],
    ["JSON without a version", () => Response.json({ other: 1 })],
  ])("rejects on a malformed body: %s", async (_name, answer) => {
    fetchMock.mockResolvedValue(answer());
    await expect(browserLivePoll(URL_PATH, new AbortController().signal)).rejects.toThrow();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives up after the timeout", async () => {
    fetchMock.mockImplementation(hangingFetch);
    const result = expect(browserLivePoll(URL_PATH, new AbortController().signal)).rejects.toMatchObject({
      name: "TimeoutError",
    });
    await vi.advanceTimersByTimeAsync(LIVE_POLL_TIMEOUT_MS - 1);
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await result;
  });

  it("stops when the page stops polling, also when it already has", async () => {
    fetchMock.mockImplementation(hangingFetch);
    const outer = new AbortController();
    const result = expect(browserLivePoll(URL_PATH, outer.signal)).rejects.toMatchObject({ name: "AbortError" });
    outer.abort();
    await result;
    expect(vi.getTimerCount()).toBe(0);

    fetchMock.mockClear();
    await expect(browserLivePoll(URL_PATH, outer.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
