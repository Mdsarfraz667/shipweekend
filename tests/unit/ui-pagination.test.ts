import { describe, expect, it } from "vitest";
import { pageWindow } from "@/components/ui/pagination";

describe("pageWindow", () => {
  it("shows all pages when few", () => {
    expect(pageWindow(2, 3)).toEqual([1, 2, 3]);
  });
  it("adds gaps around a window", () => {
    expect(pageWindow(5, 10)).toEqual([1, null, 4, 5, 6, null, 10]);
    expect(pageWindow(1, 10)).toEqual([1, 2, null, 10]);
  });
});
