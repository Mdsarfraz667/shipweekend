import Link from "next/link";
import { Badge, type BadgeTone } from "@/components/ui";
import type { FitLabel, MatchResult } from "@/lib/matching";

const LABEL_TONE: Record<FitLabel, BadgeTone> = { STRONG: "success", GOOD: "accent", PARTIAL: "neutral" };

export type FitSummaryProps = {
  fit: MatchResult;
  /** The element for the headline: a heading where the page outline needs one, else a paragraph. */
  as?: "h3" | "p";
  testId?: string;
};

/**
 * One fit, as text: "Good fit for Backend" (the label is a text badge, never colour
 * alone) and the reasons as a real list. No hooks, so server and client components share it.
 */
export function FitSummary({ fit, as: Headline = "p", testId = "fit-summary" }: FitSummaryProps) {
  return (
    <div className="space-y-1.5 [overflow-wrap:anywhere]" data-testid={testId}>
      <Headline className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm font-semibold">
        <Badge tone={LABEL_TONE[fit.label]}>{fit.labelText}</Badge>{" "}
        <span>for {fit.role}</span>
      </Headline>
      <ul className="list-disc space-y-1 pl-5 text-sm text-ink-muted">
        {fit.reasons.map((reason) => (
          <li key={reason.kind}>{reason.sentence}</li>
        ))}
      </ul>
    </div>
  );
}

/** Shown instead of a fit to a signed-in viewer whose profile is not completed. */
export function CompleteProfileForFit({ returnTo }: { returnTo: string }) {
  return (
    <p className="text-sm" data-testid="fit-complete-profile">
      <Link href={`/onboarding?next=${encodeURIComponent(returnTo)}`} className="font-semibold text-accent-ink underline">
        Complete your profile
      </Link>{" "}
      to see how you fit.
    </p>
  );
}
