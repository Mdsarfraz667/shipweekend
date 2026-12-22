import type { ReactNode } from "react";
import { ButtonLink, EmptyState } from "@/components/ui";

type DashboardSectionProps = {
  id: string;
  title: string;
  /** Shown after the title, e.g. "(2 pending)". */
  count?: number;
  description?: string;
  children: ReactNode;
};

/** One dashboard section: an h2 that labels the region, then its list or empty state. No hooks (shared by server and client). */
export function DashboardSection({ id, title, count, description, children }: DashboardSectionProps) {
  const headingId = `${id}-heading`;
  return (
    <section aria-labelledby={headingId} className="min-w-0 space-y-4" data-testid={id}>
      <div className="space-y-1">
        <h2 id={headingId} className="text-xl">
          {title}
          {count !== undefined ? <span className="font-normal text-ink-muted"> ({count})</span> : null}
        </h2>
        {description ? <p className="text-sm text-ink-muted">{description}</p> : null}
      </div>
      {children}
    </section>
  );
}

/** "And 3 more not shown." under a capped list. */
export function MoreNote({ more, noun }: { more: number; noun: string }) {
  if (more <= 0) return null;
  return (
    <p className="text-sm text-ink-muted" data-testid="more-note">
      And {more} more {noun} not shown.
    </p>
  );
}

export const EMPTY_ACTIONS = {
  postIdea: { href: "/ideas/new", label: "Post an idea" },
  browseIdeas: { href: "/ideas", label: "Browse ideas" },
} as const;

type EmptyAction = (typeof EMPTY_ACTIONS)[keyof typeof EMPTY_ACTIONS];

/** An empty section that says what to do, with one action link. */
export function DashboardEmpty({ title, description, action }: { title: string; description: string; action: EmptyAction }) {
  return (
    <EmptyState
      headingLevel={3}
      title={title}
      description={description}
      className="py-8"
      action={
        <ButtonLink href={action.href} variant="secondary">
          {action.label}
        </ButtonLink>
      }
    />
  );
}

/** Card shell for a list item; stays inside a 320px viewport (long words wrap). */
export const ITEM_CLASSES = "min-w-0 rounded-lg border border-line bg-surface p-4 shadow-card [overflow-wrap:anywhere]";
