import Link from "next/link";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { ButtonLink, Button } from "@/components/ui";
import { getCurrentUser } from "@/server/auth/session";
import { getUnreadCount } from "@/server/queries/notifications";
import { signOutAction } from "@/server/auth/actions";
import { Avatar } from "./avatar";
import { NavLink } from "./nav-link";

type NavItem = { href: string; label: string; excludes?: readonly string[] };

const POST_IDEA_HREF = "/ideas/new";

// /ideas/new has its own link, so "Ideas" is not marked current there.
const NAV: readonly NavItem[] = [
  { href: "/ideas", label: "Ideas", excludes: [POST_IDEA_HREF] },
  { href: "/demos", label: "Demos" },
];

const SIGNED_IN_NAV: readonly NavItem[] = [
  { href: "/dashboard", label: "Dashboard" },
  { href: POST_IDEA_HREF, label: "Post an idea" },
  { href: "/settings/profile", label: "Profile" },
];

export async function SiteHeader() {
  const user = await getCurrentUser();
  const items = user ? [...NAV, ...SIGNED_IN_NAV] : NAV;
  const displayName = user?.username ?? user?.name ?? "You";
  const unread = user ? await getUnreadCount(user.id) : 0;

  return (
    <header className="border-b border-line bg-canvas/95">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3 sm:px-6">
        <Link href="/" className="group flex items-center gap-2 text-ink no-underline">
          <span
            aria-hidden="true"
            className="grid h-8 w-8 place-items-center rounded-md bg-accent font-mono text-sm font-bold text-on-accent transition-transform group-hover:-rotate-6"
          >
            SW
          </span>
          <span className="text-lg font-extrabold tracking-tight">
            Ship<span className="text-accent">Weekend</span>
          </span>
        </Link>

        <nav aria-label="Main" className="order-3 w-full sm:order-none sm:w-auto">
          <ul className="flex flex-wrap gap-1">
            {items.map((item) => (
              <li key={item.href}>
                <NavLink href={item.href} excludes={item.excludes}>
                  {item.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>

        <div className="ml-auto flex min-w-0 max-w-full items-center gap-2 sm:gap-3">
          {user ? (
            <>
              <NotificationBell unread={unread} />
              <Link
                href="/settings/profile"
                className="flex min-h-11 min-w-0 items-center gap-2 rounded-md px-1 font-semibold text-ink no-underline hover:bg-sunken"
                data-testid="current-user"
              >
                <span className="shrink-0">
                  <Avatar name={user.name ?? displayName} image={user.image} />
                </span>
                <span className="min-w-0 max-w-[10rem] truncate">{displayName}</span>
              </Link>
              <form action={signOutAction} className="shrink-0">
                <Button type="submit" variant="secondary" size="sm" className="whitespace-nowrap">
                  Sign out
                </Button>
              </form>
            </>
          ) : (
            <ButtonLink href="/signin" size="sm">
              Sign in
            </ButtonLink>
          )}
        </div>
      </div>
    </header>
  );
}
