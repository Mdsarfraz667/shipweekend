"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/components/ui";
import { isAllowedDemoUrl } from "@/config/demos";

type DemoScreenshotProps = {
  /** User-supplied https URL, or null when the team gave none. */
  src: string | null;
  /** Describes the screenshot, e.g. "Screenshot of Idea title". */
  alt: string;
  className?: string;
};

/**
 * A demo screenshot from an arbitrary user-supplied https URL.
 *
 * Plain <img> on purpose: next/image would need every possible host in the
 * remote-pattern allow-list (and would proxy the image through our server).
 * The browser loads it directly, lazily, without sending a Referer. When the
 * URL is missing, not an allowed https URL, or fails to load, a placeholder is
 * shown instead.
 */
export function DemoScreenshot({ src, alt, className }: DemoScreenshotProps) {
  const [failed, setFailed] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);
  const usable = src !== null && isAllowedDemoUrl(src);

  // An image that failed before React hydrated never fires onError for us.
  useEffect(() => {
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth === 0) setFailed(true);
  }, []);

  const frame = cn("relative aspect-video w-full overflow-hidden rounded-md border border-line bg-sunken", className);

  if (!usable || failed) {
    return (
      <div className={frame} role="img" aria-label={`${alt} (no screenshot available)`} data-testid="screenshot-placeholder">
        <div aria-hidden="true" className="absolute inset-0 grid place-items-center p-4 text-center">
          <span className="font-mono text-xs font-semibold uppercase tracking-widest text-ink-muted">No screenshot</span>
        </div>
      </div>
    );
  }

  return (
    <div className={frame}>
      {/* eslint-disable-next-line @next/next/no-img-element -- arbitrary user-supplied hosts; next/image would need a host allow-list */}
      <img
        ref={imgRef}
        src={src}
        alt={alt}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="absolute inset-0 h-full w-full object-cover"
      />
    </div>
  );
}
