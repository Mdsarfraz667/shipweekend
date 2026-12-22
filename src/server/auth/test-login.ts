import "server-only";
import { z } from "zod";
import { db } from "@/server/db";
import { addUtcDays } from "@/lib/dates";

/** GitHub login rules: 1–39 chars, alphanumeric or single hyphens, no leading/trailing hyphen. We require ≥ 2. */
export const GITHUB_LOGIN_PATTERN = /^[a-zA-Z0-9](?:[a-zA-Z0-9]|-(?=[a-zA-Z0-9]))*$/;

export const TEST_GATE_CHOICES = ["PASSED", "FAILED", "UNCHECKED"] as const;
export type TestGateChoice = (typeof TEST_GATE_CHOICES)[number];

export const testLoginSchema = z.object({
  username: z
    .string()
    .trim()
    // abort: a too-short or too-long name reports that one problem, not the pattern too.
    .min(2, { error: "Username must be at least 2 characters.", abort: true })
    .max(39, { error: "Username must be at most 39 characters.", abort: true })
    .regex(GITHUB_LOGIN_PATTERN, {
      error: "Use letters, numbers and single hyphens (not at the start or end).",
    }),
  gate: z.enum(TEST_GATE_CHOICES, { error: "Choose a gate result." }),
});

export type TestLoginInput = z.infer<typeof testLoginSchema>;

export type StoredGateColumns = {
  gateStatus: "UNCHECKED" | "PASSED" | "FAILED" | "ERROR";
  githubCreatedAt: Date | null;
  gateMergedPrs: number | null;
  gateContributions: number | null;
  gateCheckedAt: Date | null;
  gateError: string | null;
};

/**
 * Stored gate columns for a fake user. Shared by the test sign-in and the test
 * factories so both describe "passes" / "fails" the same way.
 */
export function testGateColumns(
  gate: StoredGateColumns["gateStatus"],
  now: Date,
): StoredGateColumns {
  switch (gate) {
    case "PASSED":
      return {
        gateStatus: "PASSED",
        githubCreatedAt: addUtcDays(now, -3 * 365),
        gateMergedPrs: 42,
        gateContributions: 900,
        gateCheckedAt: now,
        gateError: null,
      };
    case "FAILED":
      return {
        gateStatus: "FAILED",
        githubCreatedAt: addUtcDays(now, -200),
        gateMergedPrs: 5,
        gateContributions: 40,
        gateCheckedAt: now,
        gateError: null,
      };
    case "ERROR":
      return {
        gateStatus: "ERROR",
        githubCreatedAt: null,
        gateMergedPrs: null,
        gateContributions: null,
        gateCheckedAt: now,
        gateError: "GitHub API unavailable (test fixture)",
      };
    case "UNCHECKED":
      return {
        gateStatus: "UNCHECKED",
        githubCreatedAt: null,
        gateMergedPrs: null,
        gateContributions: null,
        gateCheckedAt: null,
        gateError: null,
      };
  }
}

export type SessionUser = {
  id: string;
  username: string | null;
  name: string | null;
  image: string | null;
};

/** Creates or updates the user for a test sign-in. Only called when test login is enabled. */
export async function upsertTestUser(input: TestLoginInput, now: Date): Promise<SessionUser> {
  const gate = testGateColumns(input.gate, now);
  return db.user.upsert({
    where: { username: input.username },
    create: { username: input.username, name: input.username, ...gate },
    update: gate,
    select: { id: true, username: true, name: true, image: true },
  });
}
