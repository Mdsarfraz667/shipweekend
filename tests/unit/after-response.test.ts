import { after } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { runAfterResponse } from "@/server/after-response";

vi.mock("next/server", () => ({ after: vi.fn() }));

beforeEach(() => {
  vi.mocked(after).mockReset();
});

describe("runAfterResponse", () => {
  it("hands the task to after() and does not run it itself", () => {
    const task = vi.fn(async () => {});
    runAfterResponse(task);
    expect(after).toHaveBeenCalledExactlyOnceWith(task);
    expect(task).not.toHaveBeenCalled();
  });

  it("runs the task once, without waiting for it, when there is no request to run after", () => {
    vi.mocked(after).mockImplementation(() => {
      throw new Error("`after` was called outside a request scope");
    });
    const task = vi.fn(() => new Promise<void>(() => {}));
    expect(runAfterResponse(task)).toBeUndefined();
    expect(task).toHaveBeenCalledTimes(1);
  });
});
