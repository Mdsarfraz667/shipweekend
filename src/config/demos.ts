/** Demo submission and gallery settings (features 8 and 9). */
export const DEMO_LIMITS = {
  urlMaxLength: 300,
  descriptionMin: 20,
  descriptionMax: 1000,
} as const;

/** Demos per gallery page. */
export const DEMO_GALLERY_PAGE_SIZE = 12;

/** Highest page number the gallery accepts; larger values are treated as this one. */
export const DEMO_GALLERY_MAX_PAGE = 10_000;

/** Characters of the description used in link previews (meta description / Open Graph). */
export const DEMO_META_DESCRIPTION_LENGTH = 160;

/**
 * True for a well-formed absolute https URL with a host, no embedded
 * credentials and at most `DEMO_LIMITS.urlMaxLength` characters.
 * Pure: used by the server-side Zod schema and again before rendering a link
 * or an image, so a bad value that reached the database is never rendered.
 */
export function isAllowedDemoUrl(value: string): boolean {
  if (value.length === 0 || value.length > DEMO_LIMITS.urlMaxLength) return false;
  if (value !== value.trim()) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return url.protocol === "https:" && url.hostname.length > 0 && url.username === "" && url.password === "";
}

/** `?page=` value → 1-based page. Anything that is not a positive whole number becomes 1. */
export function parsePageParam(value: string | string[] | undefined): number {
  const raw = Array.isArray(value) ? value[0] : value;
  if (raw === undefined || !/^\d{1,6}$/.test(raw)) return 1;
  const page = Number(raw);
  if (page < 1) return 1;
  return Math.min(page, DEMO_GALLERY_MAX_PAGE);
}

/** Shortens text to at most `max` characters on a word boundary, adding "…" when cut. */
export function truncateText(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > max / 2 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}
