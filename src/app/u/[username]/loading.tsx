import { Skeleton } from "@/components/ui";

export default function PublicProfileLoading() {
  return (
    <div role="status" aria-live="polite" className="space-y-10">
      <span className="sr-only">Loading profile…</span>
      <div className="flex flex-col gap-6 rounded-lg border border-line p-6 sm:flex-row">
        <Skeleton className="h-24 w-24 rounded-pill" />
        <div className="flex-1 space-y-3">
          <Skeleton className="h-8 w-1/2" />
          <Skeleton className="h-4 w-1/4" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-5/6" />
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Skeleton className="h-12" />
        <Skeleton className="h-12" />
        <Skeleton className="h-12" />
      </div>
      <Skeleton className="h-40 w-full" />
    </div>
  );
}
