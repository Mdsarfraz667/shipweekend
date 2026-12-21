import Link from "next/link";
import { cn } from "./cn";

type PaginationProps = {
  /** 1-based current page. */
  page: number;
  totalPages: number;
  /** Builds the link for a page, e.g. (p) => `/ideas?${new URLSearchParams({ ...filters, page: String(p) })}` */
  hrefFor: (page: number) => string;
  label?: string;
};

const item = "inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border px-3 text-sm font-semibold";

/** Pages to show: first, last, and a window around the current page; null = gap. */
export function pageWindow(page: number, totalPages: number): Array<number | null> {
  const wanted = new Set([1, totalPages, page - 1, page, page + 1]);
  const pages = [...wanted].filter((p) => p >= 1 && p <= totalPages).sort((a, b) => a - b);
  return pages.flatMap((p, i) => (i > 0 && p - pages[i - 1] > 1 ? [null, p] : [p]));
}

export function Pagination({ page, totalPages, hrefFor, label = "Pagination" }: PaginationProps) {
  if (totalPages <= 1) return null;
  const current = Math.min(Math.max(1, page), totalPages);

  return (
    <nav aria-label={label} className="flex flex-wrap items-center justify-center gap-2">
      {current > 1 ? (
        <Link href={hrefFor(current - 1)} rel="prev" className={cn(item, "border-line-strong bg-surface hover:bg-sunken")}>
          Previous
        </Link>
      ) : null}
      <ul className="flex flex-wrap items-center gap-1">
        {pageWindow(current, totalPages).map((p, i) =>
          p === null ? (
            <li key={`gap-${i}`} aria-hidden="true" className="px-1 text-ink-muted">
              …
            </li>
          ) : (
            <li key={p}>
              <Link
                href={hrefFor(p)}
                aria-current={p === current ? "page" : undefined}
                aria-label={`Page ${p}`}
                className={cn(
                  item,
                  p === current
                    ? "border-ink bg-ink text-canvas"
                    : "border-line-strong bg-surface hover:bg-sunken",
                )}
              >
                {p}
              </Link>
            </li>
          ),
        )}
      </ul>
      {current < totalPages ? (
        <Link href={hrefFor(current + 1)} rel="next" className={cn(item, "border-line-strong bg-surface hover:bg-sunken")}>
          Next
        </Link>
      ) : null}
    </nav>
  );
}
