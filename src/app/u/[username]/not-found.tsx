import { ButtonLink, EmptyState } from "@/components/ui";

export default function ProfileNotFound() {
  return (
    <EmptyState
      headingLevel={1}
      title="No developer with that username"
      description="Check the spelling. Profiles use the developer's GitHub username."
      action={<ButtonLink href="/ideas">Browse ideas</ButtonLink>}
    />
  );
}
