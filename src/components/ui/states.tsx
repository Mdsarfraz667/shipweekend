import type { ReactNode } from "react";
import { cn } from "./cn";

type StateProps = {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
};

export function EmptyState({ title, description, action, className }: StateProps) {
  return (
    <div className={cn("rounded-lg border-2 border-dashed border-line px-6 py-12 text-center", className)}>
      <h2 className="text-lg font-bold">{title}</h2>
      {description ? <p className="mx-auto mt-2 max-w-prose text-ink-muted">{description}</p> : null}
      {action ? <div className="mt-6 flex justify-center">{action}</div> : null}
    </div>
  );
}

export function ErrorState({ title, description, action, className }: StateProps) {
  return (
    <div role="alert" className={cn("rounded-lg border border-danger bg-danger-soft px-6 py-8", className)}>
      <h2 className="text-lg font-bold text-danger">{title}</h2>
      {description ? <p className="mt-2 text-ink">{description}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn("animate-pulse rounded-md bg-sunken", className)} />;
}
