import { sanitise } from "./log-redact";

/*
 * Structured logging (docs/DECISIONS.md D-031). Production: one JSON object per line.
 * Elsewhere: a readable line. Everything passes through the redaction in log-redact.ts.
 * No server-only import: one browser module (team-live-client.ts) logs through it too.
 * The only file under src/ that may use `console` (ESLint `no-console`).
 */

const LEVELS = ["debug", "info", "warn", "error"] as const;
export type LogLevel = (typeof LEVELS)[number];
const DEFAULT_LEVEL: LogLevel = "info";

export type LogFields = Readonly<Record<string, unknown>>;
type Write = (message: string, fields?: LogFields) => void;
export type Logger = Readonly<Record<LogLevel, Write>>;

type Entry = { time: string; level: LogLevel; scope: string; message: string; fields: Record<string, unknown> };

/** LOG_LEVEL, read on every call; unset or unknown values mean "info". */
function threshold(): LogLevel {
  const wanted = process.env.LOG_LEVEL?.toLowerCase();
  return LEVELS.find((level) => level === wanted) ?? DEFAULT_LEVEL;
}

type ErrorView = { name: string; message: string; stack?: string; code?: unknown };

function isErrorView(value: unknown): value is ErrorView {
  return typeof value === "object" && value !== null && "name" in value && "message" in value && "stack" in value;
}

function readableValue(value: unknown): string {
  if (!isErrorView(value)) return JSON.stringify(value) ?? "undefined";
  return JSON.stringify(`${value.name}${value.code === undefined ? "" : ` ${value.code}`}: ${value.message}`);
}

/** Control characters (newlines, terminal escapes) become visible text, so one call stays one line. */
function visible(text: string): string {
  return text.replace(/[\p{Cc}\u2028\u2029]/gu, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

function readable({ time, level, scope, message, fields }: Entry): string {
  const pairs = Object.entries(fields).map(([key, value]) => ` ${key}=${readableValue(value)}`);
  const stacks = Object.values(fields).flatMap((value) => (isErrorView(value) ? (value.stack ?? "").split("\n").map((line) => `\n${visible(line)}`) : []));
  const line = `${time.slice(11, 23)} ${level.toUpperCase()} [${scope}] ${message}${pairs.join("")}`;
  return `${visible(line)}${stacks.join("")}`;
}

function sanitiseFields(fields: LogFields): Record<string, unknown> {
  try {
    return sanitise({ ...fields }) as Record<string, unknown>;
  } catch {
    // A log call must never break the request it describes.
    return { logError: "fields could not be serialised" };
  }
}

function write(level: LogLevel, scope: string, message: string, context: LogFields, fields: LogFields): void {
  if (LEVELS.indexOf(level) < LEVELS.indexOf(threshold())) return;
  const entry: Entry = {
    time: new Date().toISOString(),
    level,
    scope,
    message: String(sanitise(message)),
    // Each part on its own: a hostile field must not cost the request id. Nothing is read before this.
    fields: { ...sanitiseFields(context), ...sanitiseFields(fields) },
  };
  console[level](process.env.NODE_ENV === "production" ? JSON.stringify(entry) : readable(entry));
}

/** `context` (for example a request id) is added to every line of this logger. */
export function createLogger(scope: string, context: LogFields = {}): Logger {
  const at = (level: LogLevel): Write => (message, fields = {}) => write(level, scope, message, context, fields);
  return { debug: at("debug"), info: at("info"), warn: at("warn"), error: at("error") };
}
