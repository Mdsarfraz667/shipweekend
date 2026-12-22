import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { Card } from "@/components/ui";
import { DemoSlot } from "@/components/teams/demo-slot";
import { MembersList } from "@/components/teams/members-list";
import { ParticipationSlot } from "@/components/teams/participation-slot";
import { GoalSection, LinksSection } from "@/components/teams/plan-section";
import { TeamHeader } from "@/components/teams/team-header";
import { TasksSection, UpdatesSection } from "@/components/teams/work-sections";
import { getCurrentUser } from "@/server/auth/session";
import { getDeps } from "@/server/deps";
import { getTeamPage } from "@/server/queries/teams";

/** One query per request, shared by generateMetadata and the page. */
const loadTeamPage = cache(async (teamId: string) => {
  const viewer = await getCurrentUser();
  return getTeamPage(teamId, viewer?.id ?? null, getDeps());
});

export async function generateMetadata({ params }: PageProps<"/teams/[id]">): Promise<Metadata> {
  const { id } = await params;
  const page = await loadTeamPage(id);
  return { title: page ? `Team · ${page.idea.title}` : "Team not found" };
}

export default async function TeamPage({ params }: PageProps<"/teams/[id]">) {
  const { id } = await params;
  const page = await loadTeamPage(id);
  if (!page) notFound();

  const { team, idea, members, tasks, updates, viewer } = page;

  return (
    <div className="space-y-8">
      <TeamHeader idea={idea} team={team} />

      {team.weekendOver ? (
        <p role="note" className="rounded-md border border-line bg-sunken px-4 py-3 text-sm text-ink-muted" data-testid="weekend-over-note">
          The weekend is over. Tasks and progress updates are kept as they were and can no longer be changed.
        </p>
      ) : null}

      {!viewer.isMember ? (
        <p role="note" className="rounded-md border border-line bg-sunken px-4 py-3 text-sm text-ink-muted">
          {viewer.isSignedIn
            ? "You are viewing this team as a visitor. Only team members can add tasks and post updates."
            : "You are viewing this team as a visitor. Sign in and join a team to take part."}
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[1.5fr_1fr]">
        <div className="min-w-0 space-y-6">
          <Card>
            <GoalSection team={team} isOwner={viewer.isOwner} />
          </Card>
          <Card>
            <TasksSection teamId={team.id} tasks={tasks} members={members} isMember={viewer.isMember} weekendOver={team.weekendOver} />
          </Card>
          <Card>
            <UpdatesSection teamId={team.id} updates={updates} isMember={viewer.isMember} weekendOver={team.weekendOver} />
          </Card>
        </div>
        <div className="min-w-0 space-y-6">
          <Card>
            <MembersList members={members} memberCount={team.memberCount} />
          </Card>
          <Card>
            <LinksSection team={team} isOwner={viewer.isOwner} isMember={viewer.isMember} />
          </Card>
        </div>
      </div>

      <DemoSlot teamId={team.id} />
      <ParticipationSlot teamId={team.id} />
    </div>
  );
}
