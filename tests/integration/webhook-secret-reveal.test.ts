/** Who can read a team's webhook secret (docs/DECISIONS.md D-034). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RATE_LIMITS } from "@/config/rate-limits";
import { deriveTeamWebhookSecret } from "@/lib/webhook-secret";
import { revealWebhookSecretAction } from "@/server/actions/webhook-secret";
import { db } from "@/server/db";
import { revealWebhookSecret } from "@/server/services/webhook-secret";
import { addMember, createIdeaWithTeam, createUser, TEST_NOW, testDeps } from "../factories";
import { resetDb } from "../setup/reset-db";
import { APP_SECRET } from "../webhook-delivery";

// Only Auth.js's answer and the request headers are faked; requireUser() is the real one.
const session = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@/auth", () => ({ auth: async () => (session.userId ? { user: { id: session.userId } } : null) }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

const IDLE = { status: "idle" } as const;

function form(teamId: string): FormData {
  const data = new FormData();
  data.set("teamId", teamId);
  return data;
}

async function people() {
  const [owner, member, stranger, otherOwner] = [await createUser(), await createUser(), await createUser(), await createUser()];
  const { team, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id });
  await addMember({ teamId: team.id, userId: member.id, roleSlotId: roleSlots[0]!.id });
  await createIdeaWithTeam({ ownerId: otherOwner.id });
  return { teamId: team.id, owner: owner.id, member: member.id, stranger: stranger.id, otherOwner: otherOwner.id };
}

let who: Awaited<ReturnType<typeof people>>;
let secret: string;

beforeEach(async () => {
  await resetDb();
  vi.stubEnv("GITHUB_WEBHOOK_SECRET", APP_SECRET);
  session.userId = null;
  who = await people();
  secret = deriveTeamWebhookSecret(APP_SECRET, who.teamId);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("revealWebhookSecret", () => {
  it("gives the owner this team's secret, never the app secret", async () => {
    const result = await revealWebhookSecret(who.owner, { teamId: who.teamId }, testDeps());
    expect(result).toEqual({ ok: true, data: { webhookSecret: secret } });
    expect(JSON.stringify(result)).not.toContain(APP_SECRET);
  });

  it.each(["member", "stranger", "otherOwner"] as const)("refuses the %s", async (role) => {
    const result = await revealWebhookSecret(who[role], { teamId: who.teamId }, testDeps());
    expect(result).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    expect(JSON.stringify(result)).not.toContain(secret);
  });

  it("refuses an unknown team and an id no team can have", async () => {
    expect(await revealWebhookSecret(who.owner, { teamId: "cm5unknown" }, testDeps())).toMatchObject({ error: { code: "NOT_FOUND" } });
    for (const teamId of ["", "a\0b", "a b", "x".repeat(65)]) {
      expect(await revealWebhookSecret(who.owner, { teamId }, testDeps())).toMatchObject({ error: { code: "VALIDATION" } });
    }
  });

  it("says so when the server has no app secret", async () => {
    vi.stubEnv("GITHUB_WEBHOOK_SECRET", "too-short");
    const result = await revealWebhookSecret(who.owner, { teamId: who.teamId }, testDeps());
    expect(result).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION", message: expect.stringContaining("not configured") } });
  });

  it("is limited per owner; refused strangers do not use up a budget", async () => {
    const { limit, windowSeconds } = RATE_LIMITS.webhookSecret;
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await revealWebhookSecret(who.stranger, { teamId: who.teamId }, testDeps());
    expect(await db.rateLimit.count()).toBe(0);
    for (let i = 0; i < limit; i++) expect(await revealWebhookSecret(who.owner, { teamId: who.teamId }, testDeps())).toMatchObject({ ok: true });

    const refused = await revealWebhookSecret(who.owner, { teamId: who.teamId }, testDeps());
    expect(refused).toMatchObject({ ok: false, error: { code: "RATE_LIMITED" } });
    expect(JSON.stringify(refused)).not.toContain(secret);
    const later = testDeps({ now: new Date(TEST_NOW.getTime() + windowSeconds * 1000) });
    expect(await revealWebhookSecret(who.owner, { teamId: who.teamId }, later)).toMatchObject({ ok: true });
  });
});

describe("revealWebhookSecretAction", () => {
  it("answers the signed-in owner and logs nothing", async () => {
    const logged = (["log", "info", "warn", "error"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => undefined));
    session.userId = who.owner;
    expect(await revealWebhookSecretAction(IDLE, form(who.teamId))).toEqual({ status: "success", webhookSecret: secret });
    for (const spy of logged) expect(spy).not.toHaveBeenCalled();
  });

  it.each(["member", "stranger", "otherOwner"] as const)("refuses the signed-in %s", async (role) => {
    session.userId = who[role];
    const state = await revealWebhookSecretAction(IDLE, form(who.teamId));
    expect(state).toEqual({ status: "error", message: "Only the team owner can do that." });
  });

  it("ignores a user id sent by the client", async () => {
    session.userId = who.member;
    const data = form(who.teamId);
    for (const name of ["userId", "actorId", "ownerId"]) data.set(name, who.owner);
    expect(await revealWebhookSecretAction(IDLE, data)).toMatchObject({ status: "error" });
  });

  it("sends a signed-out visitor to the sign-in page", async () => {
    await expect(revealWebhookSecretAction(IDLE, form(who.teamId))).rejects.toMatchObject({
      digest: expect.stringContaining("NEXT_REDIRECT;replace;/signin"),
    });
  });
});
