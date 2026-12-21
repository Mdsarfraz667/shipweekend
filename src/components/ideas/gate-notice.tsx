import { ButtonLink, Card } from "@/components/ui";

type GateNoticeProps = {
  /** GATE_FAILED: requirements not met. Anything else: could not verify right now. */
  code: string;
  message: string;
};

/** Shown on /ideas/new instead of the form when the GitHub experience gate would refuse the post. */
export function GateNotice({ code, message }: GateNoticeProps) {
  const failed = code === "GATE_FAILED";
  return (
    <Card className="space-y-4" role="region" aria-labelledby="gate-notice-title">
      <h2 id="gate-notice-title" className="text-xl">
        {failed ? "Posting needs a more experienced GitHub account" : "We could not verify your GitHub account"}
      </h2>
      <p>{message}</p>
      <p className="text-ink-muted">
        {failed
          ? "To keep teams reliable, ideas can only be posted by developers whose GitHub account meets the experience requirements (account age, merged pull requests and recent contributions). Your profile settings show your numbers and what is missing."
          : "Open your profile settings to re-run the GitHub check, then come back to post your idea."}
      </p>
      <ButtonLink href="/settings/profile">Go to profile settings</ButtonLink>
    </Card>
  );
}
