import { randomUUID } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/webhooks/github/route";
import { signGithubPayload } from "@/lib/github-webhook";
import { db } from "@/server/db";
import { createIdeaWithTeam, createUser, startTeam } from "../factories";
import { resetDb } from "../setup/reset-db";

const APP_SECRET = "integration-secret-not-real-0000";

beforeEach(async () => {
  await resetDb();
  vi.stubEnv("GITHUB_WEBHOOK_SECRET", APP_SECRET);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

it("an owner who was given the webhook secret cannot put activity on another team's page", async () => {
  const victim = await createUser();
  const { team } = await createIdeaWithTeam({ ownerId: victim.id });
  await startTeam(team.id);
  await db.team.update({ where: { id: team.id }, data: { repoUrl: "https://github.com/victim/app" } });
  const body = JSON.stringify({
    ref: "refs/heads/main",
    commits: [{ message: "Forged" }],
    repository: { html_url: "https://github.com/victim/app" },
    sender: { login: "mallory" },
  });

  const response = await POST(
    new Request("http://localhost/api/webhooks/github", {
      method: "POST",
      body,
      headers: { "x-github-event": "push", "x-github-delivery": randomUUID(), "x-hub-signature-256": signGithubPayload(body, APP_SECRET) },
    }),
  );

  expect(await db.repoEvent.count()).toBe(0);
  expect(response.status).toBeGreaterThanOrEqual(400);
});
