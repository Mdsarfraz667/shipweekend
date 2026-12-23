import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SEND_TIMEOUT_MS } from "@/config/email";
import { RATE_LIMITS } from "@/config/rate-limits";
import { db } from "@/server/db";
import { createConsoleSender, type EmailMessage, type EmailSender } from "@/server/email/sender";
import { withRequestEmails, type RequestEmailQueue } from "@/server/email/request-emails";
import { err } from "@/server/result";
import { closeIdea } from "@/server/services/ideas";
import { acceptRequest, declineRequest, requestToJoin } from "@/server/services/join-requests";
import { startTeam as startTeamService } from "@/server/services/teams";
import { resetDb } from "../setup/reset-db";
import { createIdeaWithTeam, createJoinRequest, createUser, recordingEmail, testDeps } from "../factories";

const ORIGIN = "https://shipweekend.example";

beforeEach(async () => {
  vi.stubEnv("AUTH_URL", ORIGIN);
  vi.stubEnv("AUTH_SECRET", "integration-secret-not-real");
  await resetDb();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function setup() {
  const owner = await createUser({ username: "owner-ana", email: "owner@example.test" });
  const requester = await createUser({ username: "dev-ben", email: "ben@example.test" });
  const created = await createIdeaWithTeam({ ownerId: owner.id, title: "Habit tracker", roles: ["Frontend", "Backend"] });
  return { owner, requester, ...created };
}

type Setup = Awaited<ReturnType<typeof setup>>;

function pending({ idea, roleSlots, requester }: Setup) {
  return createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[0]!.id, userId: requester.id });
}

function ask({ idea, roleSlots, requester }: Setup, email: EmailSender | null, message = "") {
  return requestToJoin(requester.id, { ideaId: idea.id, roleSlotId: roleSlots[0]!.id, message }, testDeps({ email }));
}

const recipients = (sent: readonly EmailMessage[]) => sent.map((message) => message.to).sort();

describe("who is emailed", () => {
  it("emails the owner on a new request, without the requester's message", async () => {
    const s = await setup();
    const email = recordingEmail();
    expect((await ask(s, email, "my secret pitch")).ok).toBe(true);
    expect(recipients(email.sent)).toEqual(["owner@example.test"]);
    expect(email.sent[0]!.subject).toBe('dev-ben asked to join "Habit tracker"');
    expect(email.sent[0]!.text).toContain(`${ORIGIN}/ideas/${s.idea.id}`);
    expect(email.sent[0]!.text).toContain(`${ORIGIN}/unsubscribe?token=${s.owner.id}.`);
    expect(email.sent[0]!.text).not.toContain("my secret pitch");
  });

  it("sends no email for a request refused by the rate limit", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = await setup();
    const { limit } = RATE_LIMITS.joinRequest;
    for (let i = 0; i < limit; i += 1) await requestToJoin(s.requester.id, { ideaId: "missing", roleSlotId: "missing" }, testDeps());
    const email = recordingEmail();
    expect(await ask(s, email)).toMatchObject({ ok: false, error: { code: "RATE_LIMITED" } });
    expect(email.sent).toEqual([]);
  });

  it("emails the requester on accept", async () => {
    const s = await setup();
    const request = await pending(s);
    const email = recordingEmail();
    expect((await acceptRequest(s.owner.id, request.id, testDeps({ email }))).ok).toBe(true);
    expect(recipients(email.sent)).toEqual(["ben@example.test"]);
    expect(email.sent[0]!.text).toContain(`${ORIGIN}/teams/${s.team.id}`);
  });

  it("emails the requester on decline", async () => {
    const s = await setup();
    const request = await pending(s);
    const email = recordingEmail();
    expect((await declineRequest(s.owner.id, request.id, testDeps({ email }))).ok).toBe(true);
    expect(recipients(email.sent)).toEqual(["ben@example.test"]);
    expect(email.sent[0]!.subject).toContain("was declined");
  });

  it("accept also emails the competitor it auto-declines", async () => {
    const s = await setup();
    const request = await pending(s);
    const rival = await createUser({ email: "rival@example.test" });
    await createJoinRequest({ ideaId: s.idea.id, roleSlotId: s.roleSlots[0]!.id, userId: rival.id });
    const email = recordingEmail();
    await acceptRequest(s.owner.id, request.id, testDeps({ email }));
    expect(recipients(email.sent)).toEqual(["ben@example.test", "rival@example.test"]);
    expect(email.sent.find((m) => m.to === "rival@example.test")!.subject).toContain("was declined");
  });

  it.each(["close", "start"] as const)("%s emails exactly the requesters it declines", async (how) => {
    const s = await setup();
    await pending(s);
    await db.team.update({ where: { id: s.team.id }, data: { goal: "Ship it" } });
    const email = recordingEmail();
    const result =
      how === "close"
        ? await closeIdea(s.owner.id, s.idea.id, testDeps({ email }))
        : await startTeamService(s.owner.id, { teamId: s.team.id }, testDeps({ email }));
    expect(result.ok).toBe(true);
    expect(recipients(email.sent)).toEqual(["ben@example.test"]);
    expect(await db.notification.count({ where: { userId: s.requester.id, type: "JOIN_REQUEST_DECLINED" } })).toBe(1);
  });
});

describe("who is not emailed", () => {
  it("nobody who switched emails off; the in-app notification is still written", async () => {
    const s = await setup();
    await db.user.update({ where: { id: s.owner.id }, data: { emailNotifications: false } });
    const email = recordingEmail();
    expect((await ask(s, email)).ok).toBe(true);
    expect(email.sent).toEqual([]);
    expect(await db.notification.count({ where: { userId: s.owner.id } })).toBe(1);
  });

  it.each([null, "not-an-address", "a@example.test\r\nBcc: b@example.test"])("nobody when the stored email is %j", async (address) => {
    const s = await setup();
    await db.user.update({ where: { id: s.owner.id }, data: { email: address } });
    const email = recordingEmail();
    expect((await ask(s, email)).ok).toBe(true);
    expect(email.sent).toEqual([]);
  });

  it("nobody on a refused action", async () => {
    const s = await setup();
    const request = await pending(s);
    const email = recordingEmail();
    const deps = testDeps({ email });
    expect((await ask(s, email)).ok).toBe(false);
    expect((await acceptRequest(s.requester.id, request.id, deps)).ok).toBe(false);
    await declineRequest(s.owner.id, request.id, testDeps());
    expect((await declineRequest(s.owner.id, request.id, deps)).ok).toBe(false);
    expect(email.sent).toEqual([]);
  });
});

describe("sending never touches the action", () => {
  it("is attempted only after the transaction has committed", async () => {
    const s = await setup();
    const seen: number[] = [];
    // `db` uses another pooled connection than the transaction: it sees committed rows only.
    const email: EmailSender = { send: async () => void seen.push(await db.joinRequest.count()) };
    await ask(s, email);
    expect(seen).toEqual([1]);
  });

  it("sends nothing when the transaction rolls back after queueing", async () => {
    const s = await setup();
    const email = recordingEmail();
    const queue = (emails: RequestEmailQueue) =>
      emails.add([{ userId: s.owner.id, type: "JOIN_REQUEST_RECEIVED", actorId: s.requester.id, ideaId: s.idea.id }]);
    const thrown = withRequestEmails(testDeps({ email }), async (emails) => {
      queue(emails);
      throw new Error("commit failed");
    });
    await expect(thrown).rejects.toThrow("commit failed");
    await withRequestEmails(testDeps({ email }), async (emails) => {
      queue(emails);
      return err("CONFLICT", "refused");
    });
    expect(email.sent).toEqual([]);
  });

  it("leaves the work to deps.defer, so the action does not wait for it", async () => {
    const s = await setup();
    const email = recordingEmail();
    const tasks: Array<() => Promise<void>> = [];
    const deps = { ...testDeps({ email }), defer: (task: () => Promise<void>) => void tasks.push(task) };
    await requestToJoin(s.requester.id, { ideaId: s.idea.id, roleSlotId: s.roleSlots[0]!.id }, deps);
    expect(email.sent).toEqual([]);
    expect(tasks).toHaveLength(1);
    await tasks[0]!();
    expect(email.sent).toHaveLength(1);
  });

  it("a throwing sender does not fail the action, is logged without the address, and does not stop the next email", async () => {
    const s = await setup();
    const request = await pending(s);
    const rival = await createUser({ email: "rival@example.test" });
    await createJoinRequest({ ideaId: s.idea.id, roleSlotId: s.roleSlots[0]!.id, userId: rival.id });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const send = vi.fn(async (message: EmailMessage) => {
      throw new Error(`provider refused ${message.to}`);
    });
    const result = await acceptRequest(s.owner.id, request.id, testDeps({ email: { send } }));
    expect(result.ok).toBe(true);
    expect((await db.joinRequest.findUniqueOrThrow({ where: { id: request.id } })).status).toBe("ACCEPTED");
    expect(send).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(log.mock.calls)).not.toContain("example.test");
  });

  it("gives up on a sender that never answers, logs it, and still sends the next email", async () => {
    const s = await setup();
    const request = await pending(s);
    const rival = await createUser({ email: "rival@example.test" });
    await createJoinRequest({ ideaId: s.idea.id, roleSlotId: s.roleSlots[0]!.id, userId: rival.id });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const tried: string[] = [];
    let firstTried = () => {};
    const hanging = new Promise<void>((resolve) => (firstTried = resolve));
    const email: EmailSender = {
      send: ({ to }) => {
        tried.push(to);
        if (tried.length > 1) return Promise.resolve();
        firstTried();
        return new Promise(() => {});
      },
    };
    const tasks: Array<() => Promise<void>> = [];
    const deps = { ...testDeps({ email }), defer: (task: () => Promise<void>) => void tasks.push(task) };
    expect((await acceptRequest(s.owner.id, request.id, deps)).ok).toBe(true);

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const delivery = tasks[0]!();
    await hanging;
    await vi.advanceTimersByTimeAsync(SEND_TIMEOUT_MS - 1);
    expect(tried).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await delivery;

    expect([...tried].sort()).toEqual(["ben@example.test", "rival@example.test"]);
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0]![0])).toContain("EmailTimeoutError");
  });

  it("without a sender (production, nothing configured) the action works and one warning is logged", async () => {
    const s = await setup();
    const request = await pending(s);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await acceptRequest(s.owner.id, request.id, testDeps({ email: null }))).ok).toBe(true);
    const other = await createUser();
    const asked = await requestToJoin(other.id, { ideaId: s.idea.id, roleSlotId: s.roleSlots[1]!.id }, testDeps({ email: null }));
    expect(asked.ok).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a provider that throws", { send: async (m: EmailMessage) => Promise.reject(new Error(`no: ${m.to} ${m.text}`)) }],
    ["the console sender, wired in by mistake", createConsoleSender()],
  ])("production log lines hold no address, subject or body: %s", async (_name, email) => {
    const s = await setup();
    vi.stubEnv("NODE_ENV", "production");
    const lines: string[] = [];
    for (const level of ["debug", "info", "warn", "error"] as const) {
      vi.spyOn(console, level).mockImplementation((line: string) => void lines.push(line));
    }
    expect((await ask(s, email)).ok).toBe(true);
    const entry = lines.map((line) => JSON.parse(line)).find(({ scope }) => scope === "email");
    expect(entry).toMatchObject({ level: "error", message: "send failed", fields: { userId: s.owner.id, error: "Error" } });
    expect(lines.join("\n")).not.toMatch(/example\.test|Habit tracker|asked to join|unsubscribe/);
  });

  it.each(["AUTH_URL", "AUTH_SECRET"])("sends nothing without %s: no link would be right", async (name) => {
    vi.stubEnv(name, "");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const s = await setup();
    const email = recordingEmail();
    expect((await ask(s, email)).ok).toBe(true);
    expect(email.sent).toEqual([]);
  });
});
