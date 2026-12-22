import { ButtonLink, EmptyState } from "@/components/ui";

/** Matches the "Idea not found" document title set by the page's generateMetadata. */
export default function IdeaNotFound() {
  return (
    <EmptyState
      headingLevel={1}
      title="We could not find that idea"
      description="The link may be wrong, or the idea was removed."
      action={<ButtonLink href="/ideas">Browse ideas</ButtonLink>}
    />
  );
}
