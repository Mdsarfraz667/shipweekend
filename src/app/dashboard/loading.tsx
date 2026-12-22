import { Skeleton } from "@/components/ui";

export default function DashboardLoading() {
  return (
    <div role="status" aria-live="polite" className="space-y-10">
      <span className="sr-only">Loading your weekend…</span>
      <div className="space-y-3">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-9 w-1/2" />
        <Skeleton className="h-5 w-2/3" />
      </div>
      <Skeleton className="h-40 w-full" />
      <div className="grid gap-10 lg:grid-cols-2">
        <Skeleton className="h-56 w-full" />
        <Skeleton className="h-56 w-full" />
      </div>
    </div>
  );
}
