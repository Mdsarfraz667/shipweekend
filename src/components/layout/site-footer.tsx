import Link from "next/link";

export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-line bg-sunken">
      <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-6 text-sm text-ink-muted sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <p>ShipWeekend — form a team on Friday, ship a demo by Sunday.</p>
        <nav aria-label="Footer">
          <ul className="flex gap-4">
            <li>
              <Link href="/ideas" className="inline-flex min-h-11 items-center text-ink-muted hover:text-ink">
                Ideas
              </Link>
            </li>
            <li>
              <Link href="/demos" className="inline-flex min-h-11 items-center text-ink-muted hover:text-ink">
                Demos
              </Link>
            </li>
          </ul>
        </nav>
      </div>
    </footer>
  );
}
