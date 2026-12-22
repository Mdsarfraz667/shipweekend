"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef } from "react";
import { Badge, SubmitButton, cn } from "@/components/ui";
import { markNotificationReadAction, type NotificationFormState } from "@/server/actions/notifications";

export type NotificationItemView = {
  id: string;
  text: string;
  href: string | null;
  /** Already formatted with formatTimestamp on the server. */
  time: string;
  /** ISO string for <time dateTime>. */
  isoTime: string;
  unread: boolean;
};

const IDLE: NotificationFormState = { status: "idle" };

/**
 * One row. "Mark as read" is a plain form (works before hydration). After it succeeds the
 * button disappears with the re-rendered row, so focus moves to the row's link instead of
 * being lost, and the result is announced in the row's live region.
 */
export function NotificationItem({ item }: { item: NotificationItemView }) {
  const [state, formAction] = useActionState(markNotificationReadAction, IDLE);
  const focusRef = useRef<HTMLElement | null>(null);
  const textId = `notification-${item.id}`;

  useEffect(() => {
    if (state.status === "success") focusRef.current?.focus();
  }, [state]);

  return (
    <li
      aria-labelledby={textId}
      data-testid="notification-item"
      data-unread={item.unread ? "true" : "false"}
      className={cn(
        "rounded-md border bg-surface p-4",
        item.unread ? "border-l-4 border-line border-l-accent" : "border-line",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 space-y-1">
          {item.unread ? <Badge tone="accent">Unread</Badge> : null}
          <p id={textId} className={cn("break-words", item.unread ? "font-semibold" : "text-ink-muted")}>
            {item.href ? (
              <Link
                href={item.href}
                ref={(node) => {
                  focusRef.current = node;
                }}
                className="text-ink"
              >
                {item.text}
              </Link>
            ) : (
              <span
                tabIndex={-1}
                ref={(node) => {
                  focusRef.current = node;
                }}
              >
                {item.text}
              </span>
            )}
          </p>
          <p className="font-mono text-xs text-ink-muted">
            <time dateTime={item.isoTime}>{item.time}</time>
          </p>
        </div>
        {item.unread ? (
          <form action={formAction}>
            <input type="hidden" name="id" value={item.id} />
            <SubmitButton size="sm" variant="secondary" pendingLabel="Marking…" aria-describedby={textId}>
              Mark as read
            </SubmitButton>
          </form>
        ) : null}
      </div>
      <p role={state.status === "error" ? "alert" : "status"} className={cn(
        "mt-2 text-sm font-medium empty:hidden",
        state.status === "error" ? "text-danger" : "sr-only",
      )}>
        {state.status === "idle" ? "" : state.message}
      </p>
    </li>
  );
}
