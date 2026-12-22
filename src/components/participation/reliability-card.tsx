import { Card } from "@/components/ui";
import { RELIABILITY_EXPLANATION } from "@/lib/reliability";
import { getReliabilityForUser } from "@/server/queries/participation";

type ReliabilityCardProps = {
  userId: string;
};

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** Public profile card: the reliability score (or "Not enough data yet"), how it is worked out, and the numbers. */
export async function ReliabilityCard({ userId }: ReliabilityCardProps) {
  const result = await getReliabilityForUser(userId);

  return (
    <Card>
      <section aria-labelledby="reliability-title" className="flex flex-col gap-3">
        <h2 id="reliability-title" className="text-lg font-bold">
          Reliability
        </h2>
        {result.status === "SCORED" ? (
          <>
            <p className="text-3xl font-bold">
              {result.score}
              <span className="text-lg">%</span>
              <span className="sr-only"> reliability score</span>
            </p>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
              <dt className="text-ink-muted">Teams counted</dt>
              <dd className="font-semibold">{result.teamsCounted}</dd>
              <dt className="text-ink-muted">Answers counted</dt>
              <dd className="font-semibold">{result.votesCounted}</dd>
              <dt className="text-ink-muted">&ldquo;Took part&rdquo;</dt>
              <dd className="font-semibold">{result.explanation.tookPartVotes}</dd>
              <dt className="text-ink-muted">&ldquo;Did not take part&rdquo;</dt>
              <dd className="font-semibold">{result.explanation.didNotTakePartVotes}</dd>
            </dl>
            {result.explanation.repeatVotes > 0 ? (
              <p className="text-sm text-ink-muted">
                {plural(result.explanation.repeatVotes, "answer comes", "answers come")} from repeat teammates and
                count for less.
              </p>
            ) : null}
          </>
        ) : (
          <p className="text-xl font-bold">Not enough data yet</p>
        )}
        <div className="space-y-1 text-sm text-ink-muted">
          {result.status === "NOT_ENOUGH_DATA" ? (
            <p>A score appears after a finished weekend where at least two different teammates have answered.</p>
          ) : null}
          <p>
            <span className="font-semibold text-ink">How it works:</span> {RELIABILITY_EXPLANATION.lead}
          </p>
          <ul className="list-disc space-y-1 pl-5">
            {RELIABILITY_EXPLANATION.points.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
        </div>
      </section>
    </Card>
  );
}
