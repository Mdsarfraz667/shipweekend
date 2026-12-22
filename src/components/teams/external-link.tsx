import { isSafeHttpsUrl } from "@/server/services/teams";

/**
 * The one way the team page renders an external link: https-only allow-list
 * (isSafeHttpsUrl), new tab, no opener or referrer. Anything else is shown as text.
 */
export function ExternalLink({ href, label }: { href: string; label: string }) {
  // Defence in depth: never render a non-https href, even if one reached the database.
  if (!isSafeHttpsUrl(href)) return <span className="break-all">{label}</span>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="break-all">
      {label}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}
