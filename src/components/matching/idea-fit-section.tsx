import "server-only";
import { getIdeaFits } from "@/server/queries/matching";
import { CompleteProfileForFit, FitSummary } from "./fit-summary";

/**
 * "How you fit" on /ideas/[id] (F-12): one fit per open role for a signed-in viewer
 * with a completed profile; a "complete your profile" line when it is not completed;
 * nothing for signed-out visitors, the owner, team members or an idea not taking requests.
 */
export async function IdeaFitSection({ ideaId, viewerId }: { ideaId: string; viewerId: string | null }) {
  const fits = await getIdeaFits(ideaId, viewerId);
  if (fits.status === "signed-out" || fits.status === "not-applicable") return null;

  return (
    <section aria-labelledby="fit-title" className="space-y-3" data-testid="idea-fit-section">
      <h2 id="fit-title" className="text-lg">
        How you fit
      </h2>
      {fits.status === "incomplete" ? (
        <CompleteProfileForFit returnTo={`/ideas/${ideaId}`} />
      ) : (
        <ul className="space-y-3">
          {fits.roles.map((fit, index) => (
            <li key={`${index}-${fit.role}`} className="rounded-lg border border-line bg-surface p-4">
              <FitSummary fit={fit} as="h3" testId="role-fit" />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
