"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

type NavLinkProps = {
  href: string;
  children: ReactNode;
  /** Paths below `href` that have their own nav link (e.g. /ideas/new under /ideas). */
  excludes?: readonly string[];
};

function isAtOrBelow(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** True when `pathname` is `href` or a page below it, unless it is at or below one of `excludes`. */
export function isCurrentPath(pathname: string | null, href: string, excludes: readonly string[] = []): boolean {
  if (!pathname) return false;
  return isAtOrBelow(pathname, href) && !excludes.some((excluded) => isAtOrBelow(pathname, excluded));
}

/**
 * Main-navigation link. A client component because the root layout (and so the
 * header) does not re-render on client-side navigation; usePathname does.
 */
export function NavLink({ href, children, excludes }: NavLinkProps) {
  const current = isCurrentPath(usePathname(), href, excludes);
  return (
    <Link
      href={href}
      aria-current={current ? "page" : undefined}
      className="inline-flex min-h-11 items-center rounded-md px-3 font-semibold text-ink no-underline hover:bg-sunken aria-[current=page]:bg-sunken aria-[current=page]:underline aria-[current=page]:underline-offset-4"
    >
      {children}
    </Link>
  );
}
