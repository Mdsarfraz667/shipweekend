import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { IdeaForm } from "@/components/ideas/idea-form";
import { Card, EmptyState, ButtonLink } from "@/components/ui";
import { toIsoDate } from "@/lib/dates";
import { upcomingSaturdays } from "@/lib/ideas-form";
import { updateIdeaAction } from "@/server/actions/ideas";
import { requireUser } from "@/server/auth/session";
import { getDeps } from "@/server/deps";
import { getIdeaDetail, isEditable } from "@/server/queries/ideas";

export const metadata: Metadata = { title: "Edit idea" };

/** Owner only. Anyone else gets the 404 page (no hint that the idea exists); the service also refuses them. */
export default async function EditIdeaPage({ params }: PageProps<"/ideas/[id]/edit">) {
  const { id } = await params;
  const user = await requireUser(`/ideas/${encodeURIComponent(id)}/edit`);
  const idea = await getIdeaDetail(id);
  if (!idea || idea.ownerId !== user.id) notFound();

  if (!isEditable(idea)) {
    return (
      <EmptyState
        headingLevel={1}
        title="This idea can no longer be edited"
        description="It is closed, or its team has already started."
        action={<ButtonLink href={`/ideas/${idea.id}`}>Back to the idea</ButtonLink>}
      />
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl">Edit idea</h1>
        <p>
          <Link href={`/ideas/${idea.id}`}>Back to the idea</Link>
        </p>
      </div>
      <Card>
        <IdeaForm
          action={updateIdeaAction.bind(null, idea.id)}
          initialValues={{
            title: idea.title,
            problem: idea.problem,
            stack: idea.stack.join(", "),
            weekendDate: toIsoDate(idea.weekendDate),
            roles: idea.roleSlots.map((slot) => ({
              id: slot.id,
              name: slot.name,
              locked: slot.member !== null || slot._count.joinRequests > 0,
            })),
          }}
          weekendOptions={upcomingSaturdays(getDeps().now())}
          submitLabel="Save changes"
          pendingLabel="Saving…"
        />
      </Card>
    </div>
  );
}
