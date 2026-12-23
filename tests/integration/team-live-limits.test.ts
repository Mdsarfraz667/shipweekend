import { encode } from "next-auth/jwt";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as versionRoute } from "@/app/api/teams/[id]/live/version/route";
import { LIVE_OPEN_STREAM_CAPS, type LiveStreamLimits } from "@/config/live";
import { db } from "@/server/db";
import { createTeamLiveHandler, createTeamVersionHandler } from "@/server/live/handler";
import { createStreamLimiter } from "@/server/live/stream-limiter";
import { getTeamLiveVersion } from "@/server/queries/live";
import { resetDb } from "../setup/reset-db";
import { addMember, createIdeaWithTeam, createUser } from "../factories";

// Launch readiness (D-029): the cap on open streams and the polling answer, on real PostgreSQL.

const SECRET = "integration-test-placeholder-secret";
const COOKIE = "authjs.session-token";
const FAST: LiveStreamLimits = { checkIntervalMs: 20, heartbeatMs: 60_000, maxDurationMs: 5_000, retryMs: 1_000 };
/** For the cap tests: no stream ends or queries by itself, however slow the machine is. */
const LONG: LiveStreamLimits = { ...FAST, checkIntervalMs: 60_000, maxDurationMs: 10 * 60_000 };
const CHAT = "https://discord.gg/very-private-room";

beforeEach(async () => {
  vi.stubEnv("AUTH_SECRET", SECRET);
  await resetDb();
});
/** Every request's controller, so no stream outlives its test and queries during resetDb. */
let controllers: AbortController[] = [];
afterEach(() => {
  for (const controller of controllers) controller.abort();
  controllers = [];
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const cookieFor = async (userId: string) =>
  `${COOKIE}=${await encode({ token: { sub: userId }, secret: SECRET, salt: COOKIE })}`;

type Viewer = { userId?: string; address?: string; method?: string };

async function request(viewer: Viewer = {}): Promise<{ req: Request; controller: AbortController }> {
  const controller = new AbortController();
  controllers = [...controllers, controller];
  const headers = new Headers({ "x-forwarded-for": viewer.address ?? "203.0.113.1" });
  if (viewer.userId) headers.set("cookie", await cookieFor(viewer.userId));
  const req = new Request("http://localhost/api/teams/t/live", { headers, signal: controller.signal, method: viewer.method });
  return { req, controller };
}

async function seedTeam() {
  const owner = await createUser();
  const member = await createUser();
  const stranger = await createUser();
  const { team, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id });
  await addMember({ teamId: team.id, userId: member.id, roleSlotId: roleSlots[0].id });
  await db.team.update({ where: { id: team.id }, data: { chatUrl: CHAT } });
  return { teamId: team.id, memberId: member.id, strangerId: stranger.id };
}

/** A stream handler with its own counter, and helpers to fill it. */
function setup(teamId: string, options: Parameters<typeof createTeamLiveHandler>[0] = {}) {
  const limiter = createStreamLimiter();
  const handler = createTeamLiveHandler({ limits: LONG, limiter, ...options });
  const open = async (viewer: Viewer) => {
    const { req, controller } = await request(viewer);
    return { response: await handler(req, ctx(teamId)), controller };
  };
  const fill = async (viewer: Viewer, count: number) => {
    const opened: Awaited<ReturnType<typeof open>>[] = [];
    for (let i = 0; i < count; i++) opened.push(await open(viewer));
    expect(opened.map(({ response }) => response.status)).toEqual(Array(count).fill(200));
    return opened;
  };
  return { limiter, open, fill };
}

describe("the cap on open live streams", () => {
  it("answers 429 with Retry-After over the user's cap, and other viewers are not affected", async () => {
    const { teamId, memberId, strangerId } = await seedTeam();
    const { open, fill } = setup(teamId);
    const opened = await fill({ userId: memberId }, LIVE_OPEN_STREAM_CAPS.perUser);

    const refused = await open({ userId: memberId, address: "198.51.100.7" });

    expect(refused.response.status).toBe(429);
    expect(Number(refused.response.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(refused.response.headers.get("content-type")).toContain("application/json");
    const others = [await open({ userId: strangerId }), await open({})];
    expect(others.map(({ response }) => response.status)).toEqual([200, 200]);
    for (const { controller } of [...opened, ...others]) controller.abort();
  });

  it("caps signed-out viewers per address", async () => {
    const { teamId } = await seedTeam();
    const { open, fill } = setup(teamId);
    const opened = await fill({ address: "203.0.113.5" }, LIVE_OPEN_STREAM_CAPS.perAddress);

    expect((await open({ address: "203.0.113.5" })).response.status).toBe(429);
    const other = await open({ address: "203.0.113.6" });
    expect(other.response.status).toBe(200);
    for (const { controller } of [...opened, other]) controller.abort();
  });

  it("frees the slot when the browser disconnects, so the next stream opens", async () => {
    const { teamId, memberId } = await seedTeam();
    const { limiter, open, fill } = setup(teamId);
    const opened = await fill({ userId: memberId }, LIVE_OPEN_STREAM_CAPS.perUser);

    opened[0].controller.abort();

    expect(limiter.openCount(`user:${memberId}`)).toBe(LIVE_OPEN_STREAM_CAPS.perUser - 1);
    expect((await open({ userId: memberId })).response.status).toBe(200);
  });

  it("frees the slot when the body is cancelled", async () => {
    const { teamId, memberId } = await seedTeam();
    const { limiter, open } = setup(teamId);
    const { response } = await open({ userId: memberId });
    expect(limiter.keyCount()).toBe(1);
    await response.body!.cancel();
    expect(limiter.keyCount()).toBe(0);
  });

  it("frees the slot when the stream reaches its time limit", async () => {
    const { teamId, memberId } = await seedTeam();
    const { limiter, open } = setup(teamId, { limits: { ...FAST, maxDurationMs: 50 } });
    await open({ userId: memberId });
    await vi.waitFor(() => expect(limiter.keyCount()).toBe(0));
  });

  it("frees the slot when a version check fails or the team disappears", async () => {
    const { teamId, memberId } = await seedTeam();
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const later of [() => Promise.reject(new Error("db down")), () => Promise.resolve(null)]) {
      const loadVersion = vi.fn<(id: string) => Promise<string | null>>(later).mockResolvedValueOnce("a".repeat(32));
      const { limiter, open } = setup(teamId, { limits: FAST, loadVersion });
      expect((await open({ userId: memberId })).response.status).toBe(200);
      expect(limiter.keyCount()).toBe(1);
      await vi.waitFor(() => expect(limiter.keyCount()).toBe(0));
    }
  });

  it("spends no query on a refused request", async () => {
    const { teamId, memberId } = await seedTeam();
    const loadVersion = vi.fn(getTeamLiveVersion);
    const { open, fill } = setup(teamId, { loadVersion });
    await fill({ userId: memberId }, LIVE_OPEN_STREAM_CAPS.perUser);
    loadVersion.mockClear();
    for (let i = 0; i < 3; i++) expect((await open({ userId: memberId })).response.status).toBe(429);
    expect(loadVersion).not.toHaveBeenCalled();
  });

  it("holds the slot while the first version loads and frees it on 404 and 500", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const answers = [
      { status: 404, answer: () => Promise.resolve(null) },
      { status: 500, answer: () => Promise.reject(new Error("db down")) },
    ];
    for (const { status, answer } of answers) {
      const limiter = createStreamLimiter();
      const slotsDuringLoad: number[] = [];
      const loadVersion = () => {
        slotsDuringLoad.push(limiter.keyCount());
        return answer();
      };
      const handler = createTeamLiveHandler({ limits: FAST, limiter, loadVersion });
      expect((await handler((await request()).req, ctx("t1"))).status).toBe(status);
      expect(slotsDuringLoad).toEqual([1]);
      expect(limiter.keyCount()).toBe(0);
    }
  });

  it("answers 404 for a HEAD request to an unknown team", async () => {
    const response = await createTeamLiveHandler({ limits: FAST })((await request({ method: "HEAD" })).req, ctx("no-such-team"));
    expect(response.status).toBe(404);
  });

  it("holds no slot when the request was already gone, for an unknown team, or for HEAD", async () => {
    const { teamId, memberId } = await seedTeam();
    const { limiter, open } = setup(teamId);
    const gone = await request({ userId: memberId });
    gone.controller.abort();
    await createTeamLiveHandler({ limits: FAST, limiter })(gone.req, ctx(teamId));
    expect(limiter.keyCount()).toBe(0);

    const unknown = await createTeamLiveHandler({ limits: FAST, limiter })((await request()).req, ctx("no-such-team"));
    expect(unknown.status).toBe(404);
    expect(limiter.keyCount()).toBe(0);

    const head = await open({ userId: memberId, method: "HEAD" });
    expect(head.response.status).toBe(200);
    expect(head.response.body).toBeNull();
    expect(limiter.keyCount()).toBe(0);
  });
});

describe("GET /api/teams/[id]/live/version (polling)", () => {
  it("gives a member, a non-member and a signed-out viewer the version and nothing else", async () => {
    const { teamId, memberId, strangerId } = await seedTeam();
    for (const viewer of [{ userId: memberId }, { userId: strangerId }, {}]) {
      const response = await versionRoute((await request(viewer)).req, ctx(teamId));
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("application/json");
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(await response.json()).toEqual({ version: await getTeamLiveVersion(teamId) });
    }
  });

  it("answers the same version as the stream, and a new one after a write", async () => {
    const { teamId, memberId } = await seedTeam();
    const read = async () => (await (await versionRoute((await request()).req, ctx(teamId))).json()) as { version: string };
    const before = await read();
    const { open } = setup(teamId);
    const stream = await open({});
    const chunks = stream.response.body!.getReader();
    const decoder = new TextDecoder();
    const text = decoder.decode((await chunks.read()).value) + decoder.decode((await chunks.read()).value);
    expect(text).toContain(`data: ${before.version}`);
    stream.controller.abort();

    await db.task.create({ data: { teamId, title: "New task", createdById: memberId } });
    expect((await read()).version).not.toBe(before.version);
  });

  it("still answers when the viewer is over the stream cap", async () => {
    const { teamId, memberId } = await seedTeam();
    const { fill } = setup(teamId);
    const opened = await fill({ userId: memberId }, LIVE_OPEN_STREAM_CAPS.perUser);
    expect((await versionRoute((await request({ userId: memberId })).req, ctx(teamId))).status).toBe(200);
    for (const { controller } of opened) controller.abort();
  });

  it("answers 404 for an unknown team and a malformed id", async () => {
    for (const id of ["no-such-team", "x".repeat(65), "bad id!", " "]) {
      expect((await versionRoute((await request()).req, ctx(id))).status, id).toBe(404);
    }
  });

  it("answers 500 without details when the database fails, and logs no message", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const handler = createTeamVersionHandler({ loadVersion: async () => Promise.reject(new Error(`failed near ${CHAT}`)) });
    const response = await handler((await request()).req, ctx("t1"));
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain(CHAT);
    expect(JSON.stringify(errors.mock.calls)).not.toContain(CHAT);
  });
});
