import { Skeleton } from "@/components/ui";

/** One idea, not the browse list (that is ideas/(browse)/loading.tsx, "Loading ideas…"). */
export default function IdeaLoading() {
  return (
    <div role="status" aria-live="polite" className="mx-auto max-w-3xl space-y-8">
      <span className="sr-only">Loading idea…</span>
      <div className="space-y-3">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-9 w-2/3" />
        <Skeleton className="h-5 w-40" />
      </div>
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}
