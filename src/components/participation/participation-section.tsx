import { Badge, Card } from "@/components/ui";
import { getCurrentUser } from "@/server/auth/session";
import { getConfirmationState, type ConfirmationTeammate } from "@/server/queries/participation";
import { ConfirmParticipationForm } from "./confirm-participation-form";

type ParticipationSectionProps = {
  teamId: string;
};

const opensAtFormat = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
  timeZoneName: "short",
});

function TeammateRow({ teamId, teammate }: { teamId: string; teammate: ConfirmationTeammate }) {
  return (
    <li className="flex flex-col gap-3 border-t border-line py-4 first:border-t-0 sm:flex-row sm:items-center sm:justify-between">
      <span className="font-semibold">{teammate.displayName}</span>
      {teammate.answer === null ? (
        <ConfirmParticipationForm teamId={teamId} subjectId={teammate.userId} subjectName={teammate.displayName} />
      ) : (
        <Badge tone={teammate.answer ? "success" : "danger"}>
          You answered: {teammate.answer ? "took part" : "did not take part"}
        </Badge>
      )}
    </li>
  );
}

/**
 * Team page section: each member says, for every other teammate, whether they
 * took part. Renders nothing for non-members or an unknown team.
 */
export async function ParticipationSection({ teamId }: ParticipationSectionProps) {
  const viewer = await getCurrentUser();
  const state = await getConfirmationState(teamId, viewer?.id ?? null);
  if (!state || !state.isMember) return null;

  return (
    <Card>
      <section aria-labelledby="participation-title" className="flex flex-col gap-3">
        <h2 id="participation-title" className="text-lg font-bold">
          Who took part?
        </h2>
        {state.closedReason === "NOT_STARTED" ? (
          <p className="text-ink-muted">This team never started, so there is nothing to confirm.</p>
        ) : state.closedReason === "WEEKEND_NOT_OVER" ? (
          <p className="text-ink-muted">
            Confirming opens after the weekend, on{" "}
            <time dateTime={state.opensAt.toISOString()}>{opensAtFormat.format(state.opensAt)}</time>.
          </p>
        ) : state.teammates.length === 0 ? (
          <p className="text-ink-muted">You have no teammates to confirm.</p>
        ) : (
          <>
            <p className="text-sm text-ink-muted">
              Say whether each teammate really took part this weekend. You can answer once per teammate. Answers feed
              their reliability score.
            </p>
            <ul>
              {state.teammates.map((teammate) => (
                <TeammateRow key={teammate.userId} teamId={state.teamId} teammate={teammate} />
              ))}
            </ul>
          </>
        )}
      </section>
    </Card>
  );
}
