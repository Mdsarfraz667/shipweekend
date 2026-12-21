/**
 * Returns `raw` only when it is a same-origin relative path ("/ideas?page=2").
 * Absolute URLs, protocol-relative URLs ("//evil.test"), backslash tricks and
 * anything else fall back to `fallback`.
 */
export function safeCallbackUrl(raw: unknown, fallback = "/"): string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 2048) return fallback;
  if (!raw.startsWith("/") || raw.startsWith("//")) return fallback;
  // Browsers treat "\" like "/" and strip tabs/newlines: reject them outright.
  if (/[\\\u0000-\u001f\u007f]/.test(raw)) return fallback;

  const base = "http://same-origin.invalid";
  try {
    const url = new URL(raw, base);
    if (url.origin !== base) return fallback;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return fallback;
  }
}
