import { ButtonLink, Card } from "@/components/ui";
import { closeIdeaAction } from "@/server/actions/ideas";
import { CloseIdeaForm } from "./close-idea-form";
import { RescheduleForm } from "./reschedule-form";

type OwnerControlsProps = {
  ideaId: string;
  title: string;
  editable: boolean;
  /** F-18: the weekend passed and the team never started. */
  canReschedule: boolean;
};

/** Rendered only for the owner. Visibility is a convenience; the services enforce ownership. */
export function OwnerControls({ ideaId, title, editable, canReschedule }: OwnerControlsProps) {
  return (
    <Card className="space-y-4" role="region" aria-labelledby="owner-controls-title">
      <h2 id="owner-controls-title" className="text-lg">
        Your idea
      </h2>
      <RescheduleForm ideaId={ideaId} title={title} canReschedule={canReschedule} />
      {editable ? (
        <div className="flex flex-col items-start gap-4 sm:flex-row">
          <ButtonLink href={`/ideas/${ideaId}/edit`} variant="secondary">
            Edit
          </ButtonLink>
          <CloseIdeaForm action={closeIdeaAction.bind(null, ideaId)} />
        </div>
      ) : (
        <p className="text-ink-muted">This idea is closed or its team has started, so it can no longer be edited.</p>
      )}
    </Card>
  );
}
