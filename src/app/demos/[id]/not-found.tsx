import { ButtonLink, EmptyState } from "@/components/ui";

export default function DemoNotFound() {
  return (
    <EmptyState
      headingLevel={1}
      title="We could not find that demo"
      description="The link may be wrong, or the demo is not public."
      action={<ButtonLink href="/demos">See all demos</ButtonLink>}
    />
  );
}
