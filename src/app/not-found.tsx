import type { Metadata } from "next";
import { ButtonLink, EmptyState } from "@/components/ui";

export const metadata: Metadata = { title: "Not found" };

export default function NotFound() {
  return (
    <EmptyState
      headingLevel={1}
      title="We could not find that page"
      description="It may have been moved, or the link is wrong."
      action={<ButtonLink href="/">Back to the start</ButtonLink>}
    />
  );
}
