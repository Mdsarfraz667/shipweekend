import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/webhooks/github/[teamId]/route";
import { RepoActivitySection } from "@/components/teams/repo-activity";
import { WEBHOOK_LIMITS } from "@/config/webhooks";
import { signGithubPayload } from "@/lib/github-webhook";
import { deriveTeamWebhookSecret } from "@/lib/webhook-secret";
import { db } from "@/server/db";
import { getRepoEvents } from "@/server/queries/repo-events";
import { resetDb } from "../setup/reset-db";
import { createDemo, createIdeaWithTeam, createUser, startTeam } from "../factories";
import { APP_SECRET, delivery, pushBody, send } from "../webhook-delivery";

const REPO = "https://github.com/Ana/Clock";

function prBody(action: string, merged: boolean, title = "Clock screen"): string {
  return JSON.stringify({
    action,
    number: 12,
    pull_request: { title, html_url: `${REPO}/pull/12`, merged },
    repository: { html_url: REPO },
    sender: { login: "ana-dev" },
  });
}

async function teamWithRepo(options: { repoUrl: string | null; status: "FORMING" | "STARTED" | "SHIPPED" }) {
  const owner = await createUser();
  const { team } = await createIdeaWithTeam({ ownerId: owner.id });
  if (options.status !== "FORMING") await startTeam(team.id);
  if (options.status === "SHIPPED") await createDemo({ teamId: team.id, submittedById: owner.id, markShipped: true });
  await db.team.update({ where: { id: team.id }, data: { repoUrl: options.repoUrl } });
  return { teamId: team.id, ownerId: owner.id };
}

async function otherTableCounts() {
  const [notifications, updates, tasks, demos, teams] = await Promise.all([
    db.notification.count(),
    db.progressUpdate.count(),
    db.task.count(),
    db.demo.count(),
    db.team.findMany({ select: { id: true, status: true, repoUrl: true, updatedAt: true }, orderBy: { id: "asc" } }),
  ]);
  return { notifications, updates, tasks, demos, teams };
}

describe("POST /api/webhooks/github/[teamId]", () => {
  beforeEach(async () => {
    await resetDb();
    vi.stubEnv("GITHUB_WEBHOOK_SECRET", APP_SECRET);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("stores a valid push once, for the team whose repository it is", async () => {
    // Stored link differs in case, `.git` and trailing slash: it still matches.
    const { teamId } = await teamWithRepo({ repoUrl: "https://github.com/ana/clock.git/", status: "STARTED" });
    const other = await teamWithRepo({ repoUrl: "https://github.com/ana/other", status: "STARTED" });
    const before = await otherTableCounts();

    const response = await send(delivery(teamId, pushBody(REPO)));

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ status: "recorded" });
    const rows = await db.repoEvent.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      teamId,
      type: "PUSH",
      actorLogin: "ana-dev",
      branch: "main",
      commitCount: 2,
      commitMessage: "Add clock screen",
      url: `${REPO}/compare/abc...def`,
    });
    expect(await db.repoEvent.count({ where: { teamId: other.teamId } })).toBe(0);
    // Nothing else is written: no notification, no update, no team change.
    expect(await otherTableCounts()).toEqual(before);
  });

  it("stores a merged pull request as PULL_REQUEST_MERGED", async () => {
    const { teamId } = await teamWithRepo({ repoUrl: REPO, status: "STARTED" });

    const response = await send(delivery(teamId, prBody("closed", true), { event: "pull_request" }));

    expect(response.status).toBe(201);
    const rows = await db.repoEvent.findMany({ where: { teamId } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ type: "PULL_REQUEST_MERGED", prNumber: 12, prTitle: "Clock screen", url: `${REPO}/pull/12` });
  });

  it("answers 204 for a pull request action it does not show", async () => {
    const { teamId } = await teamWithRepo({ repoUrl: REPO, status: "STARTED" });
    const response = await send(delivery(teamId, prBody("edited", false), { event: "pull_request" }));
    expect(response.status).toBe(204);
    expect(await db.repoEvent.count()).toBe(0);
  });

  it("refuses a bad signature with 401 and stores nothing", async () => {
    const { teamId } = await teamWithRepo({ repoUrl: REPO, status: "STARTED" });
    vi.spyOn(console, "warn").mockImplementation(() => {});

    const wrongSecret = await send(delivery(teamId, pushBody(REPO), { secret: "some-other-secret-not-real-00" }));
    const missing = await send(delivery(teamId, pushBody(REPO), { signature: null }));
    const sha1 = await send(delivery(teamId, pushBody(REPO), { signature: `sha1=${"a".repeat(40)}` }));

    expect([wrongSecret.status, missing.status, sha1.status]).toEqual([401, 401, 401]);
    expect(await wrongSecret.json()).toEqual({ error: "Invalid signature." });
    expect(await db.repoEvent.count()).toBe(0);
  });

  it("refuses a signature computed over the same JSON with different whitespace", async () => {
    const { teamId } = await teamWithRepo({ repoUrl: REPO, status: "STARTED" });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const body = pushBody(REPO);
    const reserialised = JSON.stringify(JSON.parse(body), null, 2);

    const response = await send(delivery(teamId, body, { signature: signGithubPayload(reserialised, deriveTeamWebhookSecret(APP_SECRET, teamId)) }));

    expect(response.status).toBe(401);
    expect(await db.repoEvent.count()).toBe(0);
  });

  it("answers 202 for a repository no team has, and stores nothing", async () => {
    const { teamId } = await teamWithRepo({ repoUrl: REPO, status: "STARTED" });
    const response = await send(delivery(teamId, pushBody("https://github.com/someone/else")));
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ status: "ignored" });
    expect(await db.repoEvent.count()).toBe(0);
  });

  it("answers 200 to a replayed delivery and keeps one row", async () => {
    const { teamId } = await teamWithRepo({ repoUrl: REPO, status: "STARTED" });
    const deliveryId = randomUUID();

    const first = await send(delivery(teamId, pushBody(REPO), { deliveryId }));
    const replay = await send(delivery(teamId, pushBody(REPO), { deliveryId }));

    expect(first.status).toBe(201);
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual({ status: "duplicate" });
    expect(await db.repoEvent.count()).toBe(1);
  });

  it("keeps one row when five identical deliveries arrive at once", async () => {
    const { teamId } = await teamWithRepo({ repoUrl: REPO, status: "STARTED" });
    const deliveryId = randomUUID();
    const body = pushBody(REPO);

    const responses = await Promise.all(Array.from({ length: 5 }, () => send(delivery(teamId, body, { deliveryId }))));

    expect(responses.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 201]);
    expect(await db.repoEvent.count()).toBe(1);
  });

  it("answers 413 for a body over 1 MB, declared or streamed", async () => {
    const { teamId } = await teamWithRepo({ repoUrl: REPO, status: "STARTED" });
    const big = pushBody(REPO, { padding: "x".repeat(WEBHOOK_LIMITS.maxBodyBytes) });

    const declared = await send(delivery(teamId, big));

    // No Content-Length: a chunked body is cut off as soon as it passes the cap.
    const chunk = new Uint8Array(256 * 1024).fill(32);
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1;
        if (sent > 8) controller.close();
        else controller.enqueue(chunk);
      },
    });
    const streamed = await send(
      new Request(`http://localhost/api/webhooks/github/${teamId}`, {
        method: "POST",
        headers: { "x-github-event": "push", "x-github-delivery": randomUUID(), "x-hub-signature-256": "sha256=00" },
        body: stream,
        duplex: "half",
      } as RequestInit),
    );

    expect(declared.status).toBe(413);
    expect(streamed.status).toBe(413);
    expect(sent).toBeLessThanOrEqual(6);
    expect(await db.repoEvent.count()).toBe(0);
  });

  it("answers 204 for an event it does not accept, even when signed", async () => {
    const { teamId } = await teamWithRepo({ repoUrl: REPO, status: "STARTED" });
    const response = await send(delivery(teamId, pushBody(REPO), { event: "issues" }));
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(await db.repoEvent.count()).toBe(0);
  });

  it("answers 400 for malformed JSON or a missing delivery id, even with a valid signature", async () => {
    const { teamId } = await teamWithRepo({ repoUrl: REPO, status: "STARTED" });
    vi.spyOn(console, "warn").mockImplementation(() => {});

    const malformed = await send(delivery(teamId, '{"ref": "refs/heads/main",'));
    const wrongShape = await send(delivery(teamId, JSON.stringify({ ref: "refs/heads/main", sender: { login: "<script>" } })));
    const noDelivery = await send(delivery(teamId, pushBody(REPO), { deliveryId: null }));

    expect([malformed.status, wrongShape.status, noDelivery.status]).toEqual([400, 400, 400]);
    expect(await db.repoEvent.count()).toBe(0);
  });

  it("answers 503 and stores nothing when the secret is missing or too short", async () => {
    const { teamId } = await teamWithRepo({ repoUrl: REPO, status: "STARTED" });
    vi.spyOn(console, "warn").mockImplementation(() => {});

    vi.stubEnv("GITHUB_WEBHOOK_SECRET", "");
    const missing = await send(delivery(teamId, pushBody(REPO)));
    vi.stubEnv("GITHUB_WEBHOOK_SECRET", "too-short");
    const short = await send(delivery(teamId, pushBody(REPO), { secret: deriveTeamWebhookSecret("too-short", teamId) }));

    expect([missing.status, short.status]).toEqual([503, 503]);
    expect(await db.repoEvent.count()).toBe(0);
  });

  it("answers 405 to GET", async () => {
    const response = await GET();
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST");
  });

  it("records a shared repository for every STARTED or SHIPPED team that has its own webhook, never for FORMING ones", async () => {
    const started = await teamWithRepo({ repoUrl: REPO, status: "STARTED" });
    const shipped = await teamWithRepo({ repoUrl: "https://www.github.com/ana/clock", status: "SHIPPED" });
    const forming = await teamWithRepo({ repoUrl: REPO, status: "FORMING" });
    // The same id for all three: the unique key is (deliveryId, teamId), so no team can block another's row.
    const deliveryId = randomUUID();
    const sendToAll = async () => {
      const statuses: number[] = [];
      for (const { teamId } of [started, shipped, forming]) statuses.push((await send(delivery(teamId, pushBody(REPO), { deliveryId }))).status);
      return statuses;
    };

    expect(await sendToAll()).toEqual([201, 201, 202]);
    expect(await sendToAll()).toEqual([200, 200, 202]);

    const rows = await db.repoEvent.findMany({ select: { teamId: true, deliveryId: true } });
    expect(rows.map((r) => r.teamId).sort()).toEqual([started.teamId, shipped.teamId].sort());
    expect(rows.every((r) => r.deliveryId === deliveryId)).toBe(true);
    expect(await db.repoEvent.count({ where: { teamId: forming.teamId } })).toBe(0);
  });

  it("answers 202 when only a FORMING team has the repository", async () => {
    const { teamId } = await teamWithRepo({ repoUrl: REPO, status: "FORMING" });
    const response = await send(delivery(teamId, pushBody(REPO)));
    expect(response.status).toBe(202);
    expect(await db.repoEvent.count()).toBe(0);
  });

  it("stores hostile payload text as text and the team page renders it escaped", async () => {
    const { teamId } = await teamWithRepo({ repoUrl: REPO, status: "STARTED" });
    const hostile = `<script>alert("x")</script><img src=x onerror=alert(1)>${"T".repeat(400)}`;

    const response = await send(delivery(teamId, prBody("opened", false, hostile), { event: "pull_request" }));

    expect(response.status).toBe(201);
    const [row] = await db.repoEvent.findMany({ where: { teamId } });
    expect(row.prTitle).toHaveLength(WEBHOOK_LIMITS.textMax);
    expect(row.prTitle?.startsWith('<script>alert("x")</script>')).toBe(true);

    const html = renderToStaticMarkup(createElement(RepoActivitySection, { events: await getRepoEvents(teamId), isOwner: false }));
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain(`href="${REPO}/pull/12"`);
  });

  it("logs accepted and refused deliveries with the reason and one request id each", async () => {
    const { teamId } = await teamWithRepo({ repoUrl: REPO, status: "STARTED" });
    vi.stubEnv("NODE_ENV", "production");
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const accepted = delivery(teamId, pushBody(REPO), { deliveryId: "delivery-1" });
    accepted.headers.set("x-request-id", "request-0001");
    await send(accepted);
    await send(delivery(teamId, pushBody(REPO), { signature: null }));
    await send(delivery(teamId, pushBody(REPO), { deliveryId: "not valid!" }));
    await send(delivery(teamId, "x".repeat(WEBHOOK_LIMITS.maxBodyBytes + 1)));

    expect(info.mock.calls.map(([line]) => JSON.parse(String(line)))).toMatchObject([
      { scope: "webhook", message: "delivery accepted", fields: { requestId: "request-0001", deliveryId: "delivery-1", event: "push", outcome: "recorded" } },
    ]);
    const refused = warn.mock.calls.map(([line]) => JSON.parse(String(line)).fields as { reason: string; requestId: string });
    expect(refused.map((fields) => fields.reason)).toEqual(["missing or invalid signature", "invalid delivery id", "body too large"]);
    expect(new Set(refused.map((fields) => fields.requestId)).size).toBe(3);
  });

  it("answers 503, not 400, when the team is locked, so the delivery can be sent again", async () => {
    const { teamId } = await teamWithRepo({ repoUrl: REPO, status: "STARTED" });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const holder = new Client({ connectionString: process.env.DATABASE_URL });
    await holder.connect();
    try {
      await holder.query("BEGIN");
      await holder.query(`SELECT 1 FROM "Team" WHERE id = $1 FOR UPDATE`, [teamId]);
      expect((await send(delivery(teamId, pushBody(REPO)))).status).toBe(503);
    } finally {
      await holder.end();
    }
    expect(await db.repoEvent.count()).toBe(0);
  });

  it("never logs the secret or the payload", async () => {
    const { teamId } = await teamWithRepo({ repoUrl: REPO, status: "STARTED" });
    const logged: unknown[][] = [];
    for (const level of ["log", "info", "warn", "error"] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        logged.push(args);
      });
    }
    const marker = "payload-marker-should-not-be-logged";

    await send(delivery(teamId, pushBody(REPO, { marker }), { secret: "wrong-secret-not-real-000000" }));
    await send(delivery(teamId, JSON.stringify({ marker, sender: { login: "<bad>" } })));
    vi.stubEnv("GITHUB_WEBHOOK_SECRET", "");
    await send(delivery(teamId, pushBody(REPO, { marker })));

    const text = JSON.stringify(logged);
    expect(logged.length).toBeGreaterThan(0);
    expect(text).not.toContain(APP_SECRET);
    expect(text).not.toContain(deriveTeamWebhookSecret(APP_SECRET, teamId));
    expect(text).not.toContain(marker);
  });

  it("shows the newest 20 events, newest first", async () => {
    const { teamId } = await teamWithRepo({ repoUrl: REPO, status: "STARTED" });
    await db.repoEvent.createMany({
      data: Array.from({ length: 25 }, (_, i) => ({
        teamId,
        deliveryId: `d-${i}`,
        type: "PING" as const,
        actorLogin: "ana-dev",
        occurredAt: new Date(Date.UTC(2026, 0, 1, 0, i)),
      })),
    });

    const events = await getRepoEvents(teamId);

    expect(events).toHaveLength(WEBHOOK_LIMITS.eventsShown);
    expect(events[0].occurredAt.getUTCMinutes()).toBe(24);
    expect(events.at(-1)?.occurredAt.getUTCMinutes()).toBe(5);
  });
});
