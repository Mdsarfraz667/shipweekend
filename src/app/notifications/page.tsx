import type { Metadata } from "next";
import { MarkAllForm } from "@/components/notifications/mark-all-form";
import { NotificationItem } from "@/components/notifications/notification-item";
import { ButtonLink, EmptyState, Pagination } from "@/components/ui";
import { formatTimestamp } from "@/lib/format-date";
import { requireUser } from "@/server/auth/session";
import { getNotificationsPage, parseNotificationsPage } from "@/server/queries/notifications";

export const metadata: Metadata = { title: "Notifications" };

const HEADING_ID = "notifications-heading";

function pageHref(page: number): string {
  return page === 1 ? "/notifications" : `/notifications?page=${page}`;
}

/** Signed-in only (src/proxy.ts + requireUser). Opening the page marks nothing as read. */
export default async function NotificationsPage({ searchParams }: PageProps<"/notifications">) {
  const requested = parseNotificationsPage((await searchParams).page);
  const user = await requireUser(pageHref(requested));
  const list = await getNotificationsPage(user.id, requested);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header className="space-y-3">
        <h1 id={HEADING_ID} tabIndex={-1} className="text-3xl outline-none sm:text-4xl">
          Notifications
        </h1>
        <p className="text-ink-muted">
          {list.unread === 0 ? "Nothing unread." : `${list.unread} unread.`} Newest first.
        </p>
        {list.total > 0 ? <MarkAllForm unread={list.unread} headingId={HEADING_ID} /> : null}
      </header>

      {list.total === 0 ? (
        <EmptyState
          title="No notifications yet"
          description="When someone asks to join your idea, the owner answers your request, your team starts or a teammate submits the demo, it shows up here."
          action={<ButtonLink href="/ideas">Browse ideas</ButtonLink>}
        />
      ) : (
        <>
          <ul aria-label="Notifications" className="space-y-3">
            {list.items.map((item) => (
              <NotificationItem
                key={item.id}
                item={{
                  id: item.id,
                  text: item.text,
                  href: item.href,
                  time: formatTimestamp(item.createdAt),
                  isoTime: item.createdAt.toISOString(),
                  unread: item.unread,
                }}
              />
            ))}
          </ul>
          <Pagination page={list.page} totalPages={list.totalPages} hrefFor={pageHref} label="Notification pages" />
        </>
      )}
    </div>
  );
}
