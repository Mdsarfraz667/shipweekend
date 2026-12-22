import { GOAL_PREFIX } from "@/config/teams";
import type { TeamPage } from "@/server/queries/teams";
import { isSafeHttpsUrl } from "@/server/services/teams";
import { GoalForm } from "./goal-form";
import { LinksForm } from "./links-form";
import { StartTeamForm } from "./start-team-form";

type PlanSectionProps = { team: TeamPage["team"]; isOwner: boolean };
type LinksSectionProps = PlanSectionProps & { isMember: boolean };

/**
 * Goal + start button. While the team is FORMING the owner gets the edit form;
 * starting locks the goal in (updateTeamSettings refuses goal changes after that).
 */
export function GoalSection({ team, isOwner }: PlanSectionProps) {
  return (
    <section aria-labelledby="goal-heading" className="space-y-4">
      <h2 id="goal-heading" className="text-xl">
        Goal
      </h2>
      {team.goal ? (
        <p className="text-lg">
          <span className="text-ink-muted">{GOAL_PREFIX}</span>{" "}
          <strong className="break-words font-bold">{team.goal}</strong>
        </p>
      ) : (
        <p className="text-ink-muted">
          No goal yet. {isOwner ? "Finish the sentence below so the team knows what “done” means." : "The owner sets it before the team starts."}
        </p>
      )}
      {isOwner && team.status === "FORMING" ? (
        <>
          <GoalForm teamId={team.id} goal={team.goal} />
          <div className="border-t border-line pt-4">
            <StartTeamForm teamId={team.id} hasGoal={Boolean(team.goal)} />
          </div>
        </>
      ) : null}
      {isOwner && team.status !== "FORMING" ? (
        <p className="text-sm text-ink-muted">The goal was locked in when the team started.</p>
      ) : null}
    </section>
  );
}

function ExternalLink({ href, label }: { href: string; label: string }) {
  // Defence in depth: never render a non-https href, even if one reached the database.
  if (!isSafeHttpsUrl(href)) return <span className="break-all">{label}</span>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="break-all">
      {label}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

/**
 * Repo + chat links. Hrefs are only ever https URLs validated by the service.
 * The chat link is for members only; getTeamPage never returns it to anyone else.
 */
export function LinksSection({ team, isOwner, isMember }: LinksSectionProps) {
  return (
    <section aria-labelledby="links-heading" className="space-y-3">
      <h2 id="links-heading" className="text-xl">
        Links
      </h2>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
        <dt className="font-semibold">Repository</dt>
        <dd className="min-w-0">
          {team.repoUrl ? <ExternalLink href={team.repoUrl} label={team.repoUrl} /> : <span className="text-ink-muted">Not set</span>}
        </dd>
        <dt className="font-semibold">Chat</dt>
        <dd className="min-w-0">
          {!isMember ? (
            <span className="text-ink-muted">Visible to team members</span>
          ) : team.chatUrl ? (
            <ExternalLink href={team.chatUrl} label={team.chatUrl} />
          ) : (
            <span className="text-ink-muted">Not set</span>
          )}
        </dd>
      </dl>
      {isOwner ? <LinksForm teamId={team.id} repoUrl={team.repoUrl} chatUrl={team.chatUrl} /> : null}
    </section>
  );
}
