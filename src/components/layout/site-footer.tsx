import Link from "next/link";

export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-line bg-sunken">
      <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-6 text-sm text-ink-muted sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <p>ShipWeekend — form a team on Friday, ship a demo by Sunday.</p>
        <ul className="flex gap-4">
          <li>
            <Link href="/ideas" className="text-ink-muted hover:text-ink">
              Ideas
            </Link>
          </li>
          <li>
            <Link href="/demos" className="text-ink-muted hover:text-ink">
              Demos
            </Link>
          </li>
        </ul>
      </div>
    </footer>
  );
}
