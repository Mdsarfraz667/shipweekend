import { randomUUID } from "node:crypto";
import { POST } from "@/app/api/webhooks/github/[teamId]/route";
import { signGithubPayload } from "@/lib/github-webhook";
import { deriveTeamWebhookSecret } from "@/lib/webhook-secret";

/** Test-only app secret, set through the environment inside each test (never a real value). */
export const APP_SECRET = "integration-secret-not-real-0000";

export type DeliveryOptions = {
  event?: string;
  deliveryId?: string | null;
  /** The whole header value; null leaves it out. */
  signature?: string | null;
  /** The key to sign with. Default: the secret of the team in the URL. */
  secret?: string;
  /** Added last, for example x-forwarded-for. */
  headers?: Record<string, string>;
};

/** What GitHub would send to one team's payload URL. */
export function delivery(teamId: string, body: string, options: DeliveryOptions = {}): Request {
  const { event = "push", deliveryId = randomUUID(), headers = {} } = options;
  const signature =
    options.signature === undefined ? signGithubPayload(body, options.secret ?? deriveTeamWebhookSecret(APP_SECRET, teamId)) : options.signature;
  return new Request(`http://localhost/api/webhooks/github/${encodeURIComponent(teamId)}`, {
    method: "POST",
    body,
    headers: {
      "content-type": "application/json",
      "x-github-event": event,
      ...(deliveryId === null ? {} : { "x-github-delivery": deliveryId }),
      ...(signature === null ? {} : { "x-hub-signature-256": signature }),
      ...headers,
    },
  });
}

/** Calls the route handler the way Next.js does: the team id comes from the URL. */
export function send(request: Request): Promise<Response> {
  const teamId = decodeURIComponent(new URL(request.url).pathname.split("/").at(-1) ?? "");
  return POST(request, { params: Promise.resolve({ teamId }) });
}

export function pushBody(repoUrl: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    ref: "refs/heads/main",
    compare: `${repoUrl}/compare/abc...def`,
    commits: [{ message: "Add clock screen" }, { message: "Fix" }],
    head_commit: { message: "Fix" },
    repository: { html_url: repoUrl },
    sender: { login: "ana-dev" },
    ...extra,
  });
}
