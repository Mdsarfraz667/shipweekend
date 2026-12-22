"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * After a client-side navigation, if focus was lost (the link or button that started it
 * was removed with the old page), move it to <main> so the next Tab starts at the new
 * page's content instead of at a stale position (Chrome would otherwise continue from
 * where the removed element used to be, often past the end of the new page).
 * Focus that is still on something (e.g. a header link) is left alone.
 */
export function RouteFocus({ targetId }: { targetId: string }) {
  const pathname = usePathname();
  const previous = useRef(pathname);

  useEffect(() => {
    if (previous.current === pathname) return;
    previous.current = pathname;
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    document.getElementById(targetId)?.focus({ preventScroll: true });
  }, [pathname, targetId]);

  return null;
}
