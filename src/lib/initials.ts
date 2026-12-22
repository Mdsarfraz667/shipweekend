/**
 * Avatar initials, used everywhere an avatar has no picture. Prefer the display
 * name, fall back to the username. Parenthetical notes are ignored and only letters
 * and digits count: "Ana Nunes" → "AN", "Ana (seed)" → "AN", "seed-ana" → "SA".
 */
export function initials(user: { name?: string | null; username?: string | null }): string {
  const fromName = wordsOf(user.name);
  const words = fromName.length > 0 ? fromName : wordsOf(user.username);
  if (words.length === 0) return "?";
  const letters = words.length === 1 ? Array.from(words[0]).slice(0, 2) : [first(words[0]), first(words[1])];
  return letters.join("").toUpperCase();
}

function wordsOf(value: string | null | undefined): string[] {
  if (!value) return [];
  return value.normalize("NFC").replace(/\([^)]*\)/g, " ").match(/[\p{L}\p{N}]+/gu) ?? [];
}

function first(word: string): string {
  return Array.from(word)[0] ?? "";
}
