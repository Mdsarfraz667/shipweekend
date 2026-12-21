import { describe, expect, it } from "vitest";
import { z } from "zod";
import { err, fromZodError, ok, zodFieldErrors } from "@/server/result";

describe("Result helpers", () => {
  it("ok wraps data", () => {
    expect(ok(5)).toEqual({ ok: true, data: 5 });
    expect(ok()).toEqual({ ok: true, data: undefined });
  });

  it("err builds an error without fieldErrors unless given", () => {
    expect(err("NOT_FOUND", "Missing")).toEqual({ ok: false, error: { code: "NOT_FOUND", message: "Missing" } });
    expect(err("VALIDATION", "Bad", { a: ["x"] })).toEqual({
      ok: false,
      error: { code: "VALIDATION", message: "Bad", fieldErrors: { a: ["x"] } },
    });
  });

  it("turns a ZodError into a VALIDATION error with field paths", () => {
    const schema = z.object({
      title: z.string().min(3, { error: "Too short" }),
      tags: z.array(z.string().min(1, { error: "Empty tag" })),
    });
    const parsed = schema.safeParse({ title: "a", tags: ["ok", ""] });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;

    expect(zodFieldErrors(parsed.error)).toEqual({ title: ["Too short"], "tags.1": ["Empty tag"] });

    const result = fromZodError(parsed.error);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("VALIDATION");
    expect(result.error.fieldErrors?.title).toEqual(["Too short"]);
  });

  it("collects path-less issues under _form", () => {
    const parsed = z.string().refine(() => false, { error: "Nope" }).safeParse("x");
    if (parsed.success) throw new Error("expected failure");
    expect(zodFieldErrors(parsed.error)).toEqual({ _form: ["Nope"] });
  });
});
