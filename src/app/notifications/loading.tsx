import { Skeleton } from "@/components/ui";

const ROW_PLACEHOLDERS = 5;

export default function NotificationsLoading() {
  return (
    <div role="status" aria-live="polite" className="mx-auto max-w-3xl space-y-6">
      <span className="sr-only">Loading your notifications…</span>
      <div className="space-y-3">
        <Skeleton className="h-10 w-56" />
        <Skeleton className="h-5 w-40" />
      </div>
      <div className="space-y-3">
        {Array.from({ length: ROW_PLACEHOLDERS }, (_, i) => (
          <div key={i} className="space-y-2 rounded-md border border-line bg-surface p-4">
            <Skeleton className="h-5 w-3/4" />
            <Skeleton className="h-4 w-40" />
          </div>
        ))}
      </div>
    </div>
  );
}
