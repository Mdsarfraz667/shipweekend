import { ButtonLink, EmptyState } from "@/components/ui";

export default function TeamNotFound() {
  return (
    <EmptyState
      headingLevel={1}
      title="We could not find that team"
      description="The link may be wrong, or the idea behind it was removed."
      action={<ButtonLink href="/ideas">Browse ideas</ButtonLink>}
    />
  );
}
