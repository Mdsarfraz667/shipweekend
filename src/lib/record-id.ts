import { z } from "zod";

/** Longest accepted id (cuid ids are ~25 characters; seeded test ids are longer). */
const RECORD_ID_MAX = 64;

/** Ids in URLs are cuids (or test ids): letters, digits, "_" and "-" only. */
export const recordIdSchema = z
  .string()
  .min(1)
  .max(RECORD_ID_MAX)
  .regex(/^[A-Za-z0-9_-]+$/);

/** False for an id no row can have. Checked before the database: PostgreSQL rejects a NUL byte with an error. */
export function isPlausibleId(value: string): boolean {
  return recordIdSchema.safeParse(value).success;
}
