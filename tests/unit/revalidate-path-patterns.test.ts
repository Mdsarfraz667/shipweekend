import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * With a type, revalidatePath takes the route FILE path, route groups included, and a wrong
 * path does nothing without an error (next docs, revalidatePath). So each one must exist.
 */
const ACTIONS_DIR = "src/server/actions";
const TYPED_CALL = /revalidatePath\(\s*"([^"]+)",\s*"(page|layout)"\s*,?\s*\)/g;

const typedCalls = readdirSync(ACTIONS_DIR).flatMap((file) =>
  [...readFileSync(join(ACTIONS_DIR, file), "utf8").matchAll(TYPED_CALL)].map(([, path, type]) => ({ file, path, type })),
);

describe("revalidatePath with a type", () => {
  it("is used by the actions", () => {
    expect(typedCalls.length).toBeGreaterThan(0);
  });

  it.each(typedCalls)("$file: $path ($type) is a real route file", ({ path, type }) => {
    expect(existsSync(join("src/app", path, `${type}.tsx`))).toBe(true);
  });
});
