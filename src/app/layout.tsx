import type { Metadata, Viewport } from "next";
import { RouteFocus } from "@/components/layout/route-focus";
import { E2eBuildBanner } from "@/components/layout/e2e-build-banner";
import { SiteFooter } from "@/components/layout/site-footer";
import { SiteHeader } from "@/components/layout/site-header";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "ShipWeekend", template: "%s · ShipWeekend" },
  description: "Post an idea, form a team of up to four, build it over one weekend and publish a demo.",
};

export const viewport: Viewport = { themeColor: "#faf8f5" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body className="flex min-h-dvh flex-col">
        <a
          href="#main"
          className="sr-only z-50 rounded-md bg-ink px-4 py-2 font-semibold text-canvas focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
        >
          Skip to content
        </a>
        <E2eBuildBanner />
        <SiteHeader />
        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 outline-none sm:px-6 sm:py-12">
          {children}
        </main>
        <SiteFooter />
        <RouteFocus targetId="main" />
      </body>
    </html>
  );
}
