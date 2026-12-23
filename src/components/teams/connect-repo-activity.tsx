import { WebhookSecretForm } from "./webhook-secret-form";

/** What the owner needs to add the webhook. The secret itself is never passed to the page (D-034). */
export type WebhookSetup = {
  /** `<app origin>/api/webhooks/github/<team id>`; a placeholder origin when AUTH_URL is not set. */
  payloadUrl: string;
  secretConfigured: boolean;
};

type ConnectRepoActivityProps = { teamId: string; hasRepoUrl: boolean; webhook: WebhookSetup };

/** Owner-only block in the Links card: how to add this team's GitHub webhook. */
export function ConnectRepoActivity({ teamId, hasRepoUrl, webhook }: ConnectRepoActivityProps) {
  return (
    <div className="space-y-2 border-t border-line pt-4 text-sm" data-testid="connect-repo-activity">
      <h3 className="text-base font-bold">Connect repo activity</h3>
      {!hasRepoUrl ? (
        <p className="text-ink-muted">Save the repository link first.</p>
      ) : !webhook.secretConfigured ? (
        <p className="text-ink-muted">
          Webhook secret is not configured on this server. Ask the person who runs ShipWeekend to set it.
        </p>
      ) : (
        <ol className="list-decimal space-y-2 pl-5">
          <li>On GitHub, open the repository&apos;s Settings → Webhooks → Add webhook.</li>
          <li>
            Payload URL (only for this team):{" "}
            <code className="font-mono [overflow-wrap:anywhere]" data-testid="webhook-payload-url">
              {webhook.payloadUrl}
            </code>
          </li>
          <li>
            Content type: <code className="font-mono">application/json</code>
          </li>
          <li className="space-y-2">
            <p>Secret: this team&apos;s own secret. Only you, the owner, can see it here.</p>
            <WebhookSecretForm teamId={teamId} />
          </li>
          <li>Events: choose &ldquo;Let me select individual events&rdquo;, then tick Pushes and Pull requests.</li>
          <li>Save. GitHub sends a ping, which appears under Repo activity.</li>
        </ol>
      )}
    </div>
  );
}
