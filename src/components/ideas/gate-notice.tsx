import { ButtonLink, Card } from "@/components/ui";
import { gateNoticeContent } from "@/lib/ideas-gate-notice";

type GateNoticeProps = {
  /** GATE_FAILED: requirements not met. Anything else (GATE_ERROR): could not check GitHub right now. */
  code: string;
  message: string;
};

/** Shown on /ideas/new instead of the form when the GitHub experience gate would refuse the post. */
export function GateNotice({ code, message }: GateNoticeProps) {
  const content = gateNoticeContent(code);
  return (
    <Card className="space-y-4" role="region" aria-labelledby="gate-notice-title" data-gate-notice={content.kind}>
      <h2 id="gate-notice-title" className="text-xl">
        {content.title}
      </h2>
      <p>{message}</p>
      <p className="text-ink-muted">{content.explanation}</p>
      <ButtonLink href={content.action.href}>{content.action.label}</ButtonLink>
    </Card>
  );
}
