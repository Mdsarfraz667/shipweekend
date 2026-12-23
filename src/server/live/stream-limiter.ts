import "server-only";

export type StreamLimiter = {
  /** Takes a slot and returns the function that frees it, or null when `max` are taken. */
  acquire(key: string, max: number): (() => void) | null;
  openCount(key: string): number;
  /** How many keys hold at least one slot. */
  keyCount(): number;
};

/**
 * Counts open live streams per key, in memory (D-029). The count belongs to this server
 * process: with several processes or serverless instances the cap applies in each of them.
 */
export function createStreamLimiter(): StreamLimiter {
  const open = new Map<string, number>();
  const openCount = (key: string): number => open.get(key) ?? 0;

  function free(key: string): void {
    const left = openCount(key) - 1;
    if (left > 0) open.set(key, left);
    else open.delete(key);
  }

  function acquire(key: string, max: number): (() => void) | null {
    if (openCount(key) >= max) return null;
    open.set(key, openCount(key) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      free(key);
    };
  }

  return { acquire, openCount, keyCount: () => open.size };
}
