import { Card } from "@/components/ui";

/** Reliability score on a public profile. The participation feature (10) fills this in. */
export function Reliability() {
  return (
    <section aria-labelledby="reliability-heading" className="space-y-3">
      <h2 id="reliability-heading" className="text-xl">
        Reliability
      </h2>
      <Card>
        <p className="font-semibold">Not enough data yet</p>
        <p className="mt-1 text-sm text-ink-muted">
          Reliability is based on teammates confirming they took part. It appears after a first shipped weekend.
        </p>
      </Card>
    </section>
  );
}
