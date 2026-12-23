import { Suspense } from "react";
import { LatestDemos, LatestDemosSkeleton } from "@/components/home/latest-demos";
import { OpenIdeasSkeleton, OpenIdeasSlot } from "@/components/home/open-ideas-slot";
import { ButtonLink } from "@/components/ui";

const STEPS = [
  { n: "01", title: "Post or pick an idea", body: "Describe the problem, the stack and up to three open roles." },
  { n: "02", title: "Form a team of four", body: "Request a role. The owner accepts. Teams are capped at four." },
  { n: "03", title: "Ship by Sunday", body: "Track tasks, post updates and publish a live demo with its repo." },
] as const;

export default function HomePage() {
  return (
    <div className="space-y-16">
      <section aria-labelledby="hero-title" className="grid gap-10 lg:grid-cols-[1.4fr_1fr] lg:items-end">
        <div>
          <p className="font-mono text-sm font-semibold uppercase tracking-widest text-accent-ink">
            Fri → Sun · teams of up to 4
          </p>
          <h1 id="hero-title" className="mt-4 text-display font-extrabold">
            Build something real <span className="text-accent">this weekend.</span>
          </h1>
          <p className="mt-6 max-w-xl text-lg text-ink-muted">
            ShipWeekend matches experienced developers into small teams around one idea, keeps everyone
            accountable for 48 hours and ends with a public demo.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <ButtonLink href="/ideas">Browse ideas</ButtonLink>
            <ButtonLink href="/demos" variant="secondary">
              See shipped demos
            </ButtonLink>
          </div>
        </div>
        <ol className="relative space-y-3 rounded-lg border border-line bg-surface p-5 shadow-raised sm:p-6">
          {STEPS.map((step) => (
            <li key={step.n} className="flex gap-4">
              <span className="font-mono text-sm font-bold text-accent-ink">{step.n}</span>
              <div>
                <h2 className="text-base font-bold">{step.title}</h2>
                <p className="text-sm text-ink-muted">{step.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <Suspense fallback={<OpenIdeasSkeleton />}>
        <OpenIdeasSlot />
      </Suspense>

      <Suspense fallback={<LatestDemosSkeleton />}>
        <LatestDemos />
      </Suspense>
    </div>
  );
}
