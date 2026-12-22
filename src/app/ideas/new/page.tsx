import type { Metadata } from "next";
import { GateNotice } from "@/components/ideas/gate-notice";
import { EMPTY_IDEA_VALUES, IdeaForm } from "@/components/ideas/idea-form";
import { Card } from "@/components/ui";
import { upcomingSaturdays } from "@/lib/ideas-form";
import { createIdeaAction } from "@/server/actions/ideas";
import { requireUser } from "@/server/auth/session";
import { getDeps } from "@/server/deps";
import { requireEligibleDeveloper } from "@/server/gate/require";

export const metadata: Metadata = { title: "Post an idea" };

/**
 * Signed-in only. If the GitHub gate would refuse, explain why instead of showing a
 * form that cannot succeed. The real enforcement is in the createIdea service.
 */
export default async function NewIdeaPage() {
  const user = await requireUser("/ideas/new");
  const deps = getDeps();
  const gate = await requireEligibleDeveloper(user.id, deps);

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h1 className="text-2xl">Post an idea</h1>
      {gate.ok ? (
        <Card>
          <IdeaForm
            action={createIdeaAction}
            initialValues={EMPTY_IDEA_VALUES}
            weekendOptions={upcomingSaturdays(deps.now())}
            submitLabel="Post idea"
            pendingLabel="Posting…"
          />
        </Card>
      ) : (
        <GateNotice code={gate.error.code} message={gate.error.message} />
      )}
    </div>
  );
}
