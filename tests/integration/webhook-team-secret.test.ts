/** One webhook URL and one secret per team (docs/DECISIONS.md D-034). */
import { existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deriveTeamWebhookSecret } from "@/lib/webhook-secret";
import { db } from "@/server/db";
import { createIdeaWithTeam, createUser, startTeam } from "../factories";
import { resetDb } from "../setup/reset-db";
import { APP_SECRET, delivery, pushBody, send } from "../webhook-delivery";

const REPO_A = "https://github.com/ana/clock";
const REPO_B = "https://github.com/ben/radio";
const REFUSED = { error: "Invalid signature." };

const secretOf = (teamId: string) => deriveTeamWebhookSecret(APP_SECRET, teamId);

async function teamWith(repoUrl: string, started = true): Promise<string> {
  const owner = await createUser();
  const { team } = await createIdeaWithTeam({ ownerId: owner.id });
  if (started) await startTeam(team.id);
  await db.team.update({ where: { id: team.id }, data: { repoUrl } });
  return team.id;
}

async function expectRefused(response: Response): Promise<void> {
  expect(response.status).toBe(401);
  expect(await response.json()).toEqual(REFUSED);
  expect(await db.repoEvent.count()).toBe(0);
}

let teamA: string;
let teamB: string;

beforeEach(async () => {
  await resetDb();
  vi.stubEnv("GITHUB_WEBHOOK_SECRET", APP_SECRET);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  [teamA, teamB] = [await teamWith(REPO_A), await teamWith(REPO_B)];
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("a secret works for one team only", () => {
  it("an owner who was given the webhook secret cannot put activity on another team's page", async () => {
    // Team A's owner knows team A's secret. Neither URL lets them write about team B.
    await expectRefused(await send(delivery(teamB, pushBody(REPO_B), { secret: secretOf(teamA) })));

    const ownUrl = await send(delivery(teamA, pushBody(REPO_B)));
    expect(ownUrl.status).toBe(202);
    expect(await ownUrl.json()).toEqual({ status: "ignored" });
    expect(await db.repoEvent.count()).toBe(0);
  });

  it("the app secret itself is not accepted as a signature key", async () => {
    await expectRefused(await send(delivery(teamA, pushBody(REPO_A), { secret: APP_SECRET })));
  });

  it("the old address without a team id has no route any more (tests/e2e/webhooks.spec.ts sends to it)", () => {
    expect(existsSync("src/app/api/webhooks/github/[teamId]/route.ts")).toBe(true);
    expect(existsSync("src/app/api/webhooks/github/route.ts")).toBe(false);
  });

  it("the right URL, secret and repository store one row, for that team only; a replay stores nothing", async () => {
    const deliveryId = randomUUID();
    expect((await send(delivery(teamA, pushBody(REPO_A), { deliveryId }))).status).toBe(201);
    const replay = await send(delivery(teamA, pushBody(REPO_A), { deliveryId }));

    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual({ status: "duplicate" });
    expect(await db.repoEvent.findMany({ select: { teamId: true } })).toEqual([{ teamId: teamA }]);
  });

  it("a team with the same repository gets nothing from another team's webhook", async () => {
    const sharing = await teamWith(REPO_A);
    expect((await send(delivery(teamA, pushBody(REPO_A)))).status).toBe(201);
    expect(await db.repoEvent.count({ where: { teamId: sharing } })).toBe(0);
  });

  it("stores nothing for a FORMING team, even with its own secret", async () => {
    const forming = await teamWith("https://github.com/cat/new", false);
    expect((await send(delivery(forming, pushBody("https://github.com/cat/new")))).status).toBe(202);
    expect(await db.repoEvent.count()).toBe(0);
  });
});

describe("before the signature is verified", () => {
  const MALFORMED = ["not an id", "a.b", "a\0b", "../teams", "x".repeat(65)];

  it("an unknown and a malformed team id get the same answer as a wrong signature", async () => {
    const wrong = await send(delivery(teamA, pushBody(REPO_A), { secret: APP_SECRET }));
    const expected = { status: wrong.status, headers: [...wrong.headers], body: await wrong.text() };
    expect(expected).toMatchObject({ status: 401, body: JSON.stringify(REFUSED) });

    for (const teamId of ["cm5unknownteam", ...MALFORMED]) {
      const response = await send(delivery(teamId, pushBody(REPO_A), { secret: secretOf(teamA) }));
      expect({ status: response.status, headers: [...response.headers], body: await response.text() }).toEqual(expected);
    }
    expect(await db.repoEvent.count()).toBe(0);
  });

  it("neither teams nor events are queried", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    // Without the tables, any query on them fails, and the route answers 500.
    await db.$executeRaw`ALTER TABLE "Team" RENAME TO "TeamGone"`;
    await db.$executeRaw`ALTER TABLE "RepoEvent" RENAME TO "RepoEventGone"`;
    try {
      for (const teamId of [teamA, "cm5unknownteam", ...MALFORMED]) {
        expect((await send(delivery(teamId, pushBody(REPO_A), { secret: APP_SECRET }))).status).toBe(401);
      }
      expect(error).not.toHaveBeenCalled();
      // The check works: a valid signature does reach the database.
      expect((await send(delivery(teamA, pushBody(REPO_A)))).status).toBe(500);
    } finally {
      await db.$executeRaw`ALTER TABLE "TeamGone" RENAME TO "Team"`;
      await db.$executeRaw`ALTER TABLE "RepoEventGone" RENAME TO "RepoEvent"`;
    }
  });

  it("a correctly signed delivery for a team that does not exist stores nothing (202)", async () => {
    expect((await send(delivery("cm5deletedteam", pushBody(REPO_A)))).status).toBe(202);
    expect(await db.repoEvent.count()).toBe(0);
  });
});
