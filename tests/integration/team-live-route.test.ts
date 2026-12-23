import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/teams/[id]/live/route";
import type { LiveStreamLimits } from "@/config/live";
import { db } from "@/server/db";
import { createTeamLiveHandler } from "@/server/live/handler";
import { getTeamLiveVersion } from "@/server/queries/live";
import { resetDb } from "../setup/reset-db";
import { addMember, createIdeaWithTeam, createUser, startTeam as startTeamRow } from "../factories";

// F-17: GET /api/teams/[id]/live with short injected intervals (real PostgreSQL, no real waiting of seconds).

beforeEach(resetDb);
afterEach(() => vi.restoreAllMocks());

const FAST: LiveStreamLimits = { checkIntervalMs: 20, heartbeatMs: 60_000, maxDurationMs: 5_000, retryMs: 1_000 };
const CHAT = "https://discord.gg/very-private-room";
const GOAL = "post a secret-goal-text idea";
const TASK = "Secret task title text";

function request(teamId: string, controller = new AbortController()): [Request, AbortController] {
  return [new Request(`http://localhost/api/teams/${teamId}/live`, { signal: controller.signal }), controller];
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

async function seedTeam() {
  const owner = await createUser();
  const member = await createUser();
  const { team, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id });
  await addMember({ teamId: team.id, userId: member.id, roleSlotId: roleSlots[0].id });
  await startTeamRow(team.id, GOAL);
  await db.team.update({ where: { id: team.id }, data: { chatUrl: CHAT, repoUrl: "https://github.com/acme/app" } });
  await db.task.create({ data: { teamId: team.id, title: TASK, createdById: owner.id } });
  return { teamId: team.id, ownerId: owner.id };
}

type Reader = ReadableStreamDefaultReader<Uint8Array>;

/**
 * A read that lost a race against the timeout is still pending; it is kept here and
 * reused by the next call, so no chunk is ever dropped.
 */
const pendingReads = new WeakMap<Reader, Promise<ReadableStreamReadResult<Uint8Array>>>();
const decoder = new TextDecoder();

function nextRead(reader: Reader): Promise<ReadableStreamReadResult<Uint8Array>> {
  const pending = pendingReads.get(reader) ?? reader.read();
  pendingReads.set(reader, pending);
  return pending;
}

/** Reads until `done` or until `ms` pass; returns the text and whether the stream ended. */
async function readFor(reader: Reader, ms: number): Promise<{ text: string; ended: boolean }> {
  const deadline = Date.now() + ms;
  let text = "";
  while (Date.now() < deadline) {
    const timeout = new Promise<"timeout">((resolve) => setTimeout(() => resolve("timeout"), deadline - Date.now()));
    const next = await Promise.race([nextRead(reader), timeout]);
    if (next === "timeout") return { text, ended: false };
    pendingReads.delete(reader);
    if (next.done) return { text, ended: true };
    text += decoder.decode(next.value, { stream: true });
  }
  return { text, ended: false };
}

/** Reads until `predicate(text)` holds or `ms` pass. */
async function readUntil(reader: Reader, predicate: (text: string) => boolean, ms = 5_000): Promise<string> {
  const deadline = Date.now() + ms;
  let text = "";
  while (Date.now() < deadline && !predicate(text)) {
    const chunk = await readFor(reader, Math.min(100, deadline - Date.now()));
    text += chunk.text;
    if (chunk.ended) break;
  }
  return text;
}

const versions = (text: string): string[] => [...text.matchAll(/^event: version\ndata: ([0-9a-f]+)$/gm)].map((m) => m[1]);

describe("GET /api/teams/[id]/live", () => {
  it("answers text/event-stream, uncached, and sends the current version first", async () => {
    const { teamId } = await seedTeam();
    const [req, controller] = request(teamId);
    const response = await createTeamLiveHandler({ limits: FAST })(req, ctx(teamId));

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
    expect(response.headers.get("cache-control")).toContain("no-store");
    const reader = response.body!.getReader();
    const text = await readUntil(reader, (t) => versions(t).length >= 1);
    expect(text).toMatch(/^retry: 1000\n\n/);
    expect(versions(text)).toEqual([await getTeamLiveVersion(teamId)]);
    controller.abort();
  });

  it("sends a new version after a write", async () => {
    const { teamId, ownerId } = await seedTeam();
    const [req, controller] = request(teamId);
    const reader = (await createTeamLiveHandler({ limits: FAST })(req, ctx(teamId))).body!.getReader();
    const first = await readUntil(reader, (t) => versions(t).length >= 1);

    await db.progressUpdate.create({ data: { teamId, authorId: ownerId, body: "Auth works." } });
    const more = await readUntil(reader, (t) => versions(t).length >= 1);

    expect(versions(more)).toHaveLength(1);
    expect(versions(more)[0]).not.toBe(versions(first)[0]);
    expect(versions(more)[0]).toBe(await getTeamLiveVersion(teamId));
    controller.abort();
  });

  it("sends nothing but heartbeats when nothing changed", async () => {
    const { teamId } = await seedTeam();
    const [req, controller] = request(teamId);
    const limits = { ...FAST, heartbeatMs: 50 };
    const reader = (await createTeamLiveHandler({ limits })(req, ctx(teamId))).body!.getReader();
    await readUntil(reader, (t) => versions(t).length >= 1);

    const { text } = await readFor(reader, 400);

    expect(versions(text)).toEqual([]);
    expect(text).toContain(": heartbeat\n\n");
    controller.abort();
  });

  it("closes itself at the time limit", async () => {
    const { teamId } = await seedTeam();
    const [req] = request(teamId);
    const reader = (await createTeamLiveHandler({ limits: { ...FAST, maxDurationMs: 150 } })(req, ctx(teamId))).body!.getReader();

    const { ended } = await readFor(reader, 3_000);

    expect(ended).toBe(true);
  });

  it("stops checking and ends the stream when the client disconnects", async () => {
    const { teamId } = await seedTeam();
    const loadVersion = vi.fn(getTeamLiveVersion);
    const [req, controller] = request(teamId);
    const reader = (await createTeamLiveHandler({ limits: FAST, loadVersion })(req, ctx(teamId))).body!.getReader();
    await readFor(reader, 100);

    controller.abort();
    const { ended } = await readFor(reader, 1_000);
    const callsAfterAbort = loadVersion.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, FAST.checkIntervalMs * 10));

    expect(ended).toBe(true);
    // At most one check that was already running when the abort came.
    expect(loadVersion.mock.calls.length).toBeLessThanOrEqual(callsAfterAbort + 1);
  });

  it("stops checking when the reader cancels the body", async () => {
    const { teamId } = await seedTeam();
    const loadVersion = vi.fn(getTeamLiveVersion);
    const [req] = request(teamId);
    const reader = (await createTeamLiveHandler({ limits: FAST, loadVersion })(req, ctx(teamId))).body!.getReader();
    await readFor(reader, 100);

    await reader.cancel();
    const callsAfterCancel = loadVersion.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, FAST.checkIntervalMs * 10));

    expect(loadVersion.mock.calls.length).toBeLessThanOrEqual(callsAfterCancel + 1);
  });

  it("ends the stream cleanly and logs without team content when a version check fails", async () => {
    const { teamId } = await seedTeam();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    let calls = 0;
    const loadVersion = async (id: string) => {
      calls += 1;
      if (calls > 1) throw new Error(`database is down while reading ${GOAL}`);
      return getTeamLiveVersion(id);
    };
    const [req] = request(teamId);
    const reader = (await createTeamLiveHandler({ limits: FAST, loadVersion })(req, ctx(teamId))).body!.getReader();

    const { ended } = await readFor(reader, 2_000);

    expect(ended).toBe(true);
    expect(errors).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(errors.mock.calls)).not.toContain(GOAL);
  });

  it("answers 404 for an unknown team and for a malformed id, without a stream", async () => {
    await seedTeam();
    const handler = createTeamLiveHandler({ limits: FAST });
    for (const id of ["no-such-team", "x".repeat(65), "bad id!", " "]) {
      const [req] = request(encodeURIComponent(id));
      const response = await handler(req, ctx(id));
      expect(response.status, id).toBe(404);
      expect(response.headers.get("content-type"), id).toContain("application/json");
    }
  });

  it("never sends team text or the chat link, before or after a change", async () => {
    const { teamId, ownerId } = await seedTeam();
    const [req, controller] = request(teamId);
    const reader = (await createTeamLiveHandler({ limits: FAST })(req, ctx(teamId))).body!.getReader();
    const first = await readUntil(reader, (t) => versions(t).length >= 1);
    await db.progressUpdate.create({ data: { teamId, authorId: ownerId, body: "Update body text here" } });
    const after = await readUntil(reader, (t) => versions(t).length >= 1);
    const body = first + after;

    for (const secret of [CHAT, "discord", GOAL, "secret", TASK, "Update body text", ownerId]) {
      expect(body).not.toContain(secret);
    }
    // Only SSE fields we expect: retry, event, data (hex), comments.
    for (const line of body.split("\n").filter(Boolean)) {
      expect(line).toMatch(/^(retry: \d+|event: version|data: [0-9a-f]{32}|: heartbeat)$/);
    }
    controller.abort();
  });

  it("is exported as GET on the Node.js runtime and answers 404 for an unknown team", async () => {
    const route = await import("@/app/api/teams/[id]/live/route");
    expect(route.runtime).toBe("nodejs");
    const [req] = request("no-such-team");
    const response = await GET(req, ctx("no-such-team"));
    expect(response.status).toBe(404);
  });
});
