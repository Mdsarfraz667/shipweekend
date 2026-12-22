import { z } from "zod";
import { safeCallbackUrl } from "@/lib/safe-redirect";

/**
 * Hidden field posted by both sign-in forms: did the /signin URL carry a
 * `callbackUrl` at all? The page always posts a normalised callbackUrl ("/"
 * when there was none or it was unsafe), so this flag is how the action tells
 * "no destination" (plain "Sign in" link → onboarding) apart from "go back to /".
 */
export const HAS_CALLBACK_FIELD = "hasCallbackUrl";

export const CALLBACK_PRESENT = "1";
export const CALLBACK_ABSENT = "0";

const hasCallbackSchema = z.enum([CALLBACK_PRESENT, CALLBACK_ABSENT]);

/** Value of the hidden field for the raw `callbackUrl` search param of /signin. */
export function hasCallbackFieldValue(raw: string | string[] | undefined): string {
  return raw === undefined ? CALLBACK_ABSENT : CALLBACK_PRESENT;
}

/**
 * Where to go after signing in.
 *
 * - The target is always `safeCallbackUrl(callbackUrl)`: same-origin paths only.
 * - Only when the target is "/" AND the form says the sign-in page had no
 *   callbackUrl does the user go through `/onboarding?next=/`, which shows the
 *   profile form to users whose profile is incomplete and forwards everyone else.
 * - A missing or forged flag (anything but "0" or "1") counts as "a callbackUrl
 *   was present": the user simply lands on the target. The flag can never point
 *   anywhere else, so forging it at worst adds or skips the onboarding detour.
 */
export function postSignInTarget(formData: FormData): string {
  const target = safeCallbackUrl(formData.get("callbackUrl"));
  if (target !== "/") return target;
  const flag = hasCallbackSchema.safeParse(formData.get(HAS_CALLBACK_FIELD));
  if (!flag.success || flag.data === CALLBACK_PRESENT) return target;
  return `/onboarding?next=${encodeURIComponent(target)}`;
}
