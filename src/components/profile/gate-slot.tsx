import { Card } from "@/components/ui";

/**
 * Placeholder for the GitHub experience check panel on /settings/profile.
 * The gate feature (3) replaces this component's content; keep the section
 * and its heading id so the page layout and tests stay stable.
 */
export function GateSlot() {
  return (
    <section aria-labelledby="github-gate-heading">
      <Card className="space-y-2">
        <h2 id="github-gate-heading" className="text-xl">
          GitHub experience check
        </h2>
        <p className="text-ink-muted">Your GitHub experience check appears here.</p>
      </Card>
    </section>
  );
}
