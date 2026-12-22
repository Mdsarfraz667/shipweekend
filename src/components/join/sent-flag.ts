/**
 * Which ideas the current browser tab has just sent a join request for.
 *
 * A successful request revalidates the idea page, so the form (and its success message)
 * is replaced by the "Your request" status in the same render: the form never gets to
 * announce anything. The form marks the idea when it submits; the status reads the mark
 * when it appears, moves focus to itself and clears it. Browser memory only: a reload
 * or a later visit shows the status without the "just sent" message.
 */
const justSent = new Set<string>();

export function markRequestSent(ideaId: string): void {
  justSent.add(ideaId);
}

export function clearRequestSent(ideaId: string): void {
  justSent.delete(ideaId);
}

export function wasRequestSent(ideaId: string): boolean {
  return typeof window !== "undefined" && justSent.has(ideaId);
}
