import { ButtonLink, EmptyState } from "@/components/ui";

export default function TeamNotFound() {
  return (
    <div>
      <h1 className="sr-only">Team not found</h1>
      <EmptyState
        title="We could not find that team"
        description="The link may be wrong, or the idea behind it was removed."
        action={<ButtonLink href="/ideas">Browse ideas</ButtonLink>}
      />
    </div>
  );
}
