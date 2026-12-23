import type { ZodError } from "zod";

export type ErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "VALIDATION"
  | "CONFLICT"
  | "GATE_FAILED"
  | "GATE_ERROR"
  | "RULE_VIOLATION"
  /** F-18: request, accept or start on an idea whose weekend has passed. */
  | "WEEKEND_OVER"
  | "RATE_LIMITED"
  | "INTERNAL";

export type AppError = {
  code: ErrorCode;
  message: string;
  fieldErrors?: Record<string, string[]>;
};

export type Result<T> = { ok: true; data: T } | { ok: false; error: AppError };

export function ok(): Result<void>;
export function ok<T>(data: T): Result<T>;
export function ok<T>(data?: T): Result<T | undefined> {
  return { ok: true, data };
}

export function err<T = never>(
  code: ErrorCode,
  message: string,
  fieldErrors?: Record<string, string[]>,
): Result<T> {
  return fieldErrors
    ? { ok: false, error: { code, message, fieldErrors } }
    : { ok: false, error: { code, message } };
}

/** Field path → messages. Issues without a path are collected under "_form". */
export function zodFieldErrors(error: ZodError): Record<string, string[]> {
  return error.issues.reduce<Record<string, string[]>>((acc, issue) => {
    const key = issue.path.length > 0 ? issue.path.map(String).join(".") : "_form";
    return { ...acc, [key]: [...(acc[key] ?? []), issue.message] };
  }, {});
}

export function fromZodError<T = never>(
  error: ZodError,
  message = "Please fix the highlighted fields.",
): Result<T> {
  return err<T>("VALIDATION", message, zodFieldErrors(error));
}
