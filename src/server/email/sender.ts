import "server-only";
import { createLogger } from "@/lib/logger";

const log = createLogger("email");

/*
 * The email interface (docs/DECISIONS.md D-033). Services never import a provider: they get
 * `deps.email`, chosen once in createEmailSender() below.
 */

export type EmailMessage = {
  to: string;
  subject: string;
  /** Plain text is the whole email. If an HTML part is ever added, user text in it must be escaped. */
  text: string;
  /** Extra headers (List-Unsubscribe, List-Unsubscribe-Post). A provider must pass them on. */
  headers: Readonly<Record<string, string>>;
};

export interface EmailSender {
  /**
   * Hands one message to the provider. Rejects when the provider refuses it; the caller logs
   * that and carries on. A send that takes longer than SEND_TIMEOUT_MS is logged as failed, but
   * it is not cancelled: give the request its own, shorter timeout too, so it does not linger.
   */
  send(message: EmailMessage): Promise<void>;
}

type EnvLike = Readonly<Record<string, string | undefined>>;

const CONSOLE = "console";

/**
 * Chooses the sender from EMAIL_PROVIDER. Null means "no email is sent"; deliverRequestEmails()
 * then logs one warning and skips.
 *
 * To plug in a real provider (Resend, SES, Postmark, …):
 *   1. add `src/server/email/<name>-sender.ts` exporting a function that returns an EmailSender
 *      (pass `message.headers` through; time out; throw on a non-2xx answer);
 *   2. add a case for it below, reading its key and From address from `env`, and return null
 *      when one is missing;
 *   3. document the variables in .env.example and README.md.
 *
 * The console sender is refused in production: it delivers nothing, so using it there would
 * look like working email, and it prints message bodies. An unknown name is not replaced by
 * the console either, so a typo shows up as the warning.
 */
export function createEmailSender(env: EnvLike = process.env): EmailSender | null {
  switch (env.EMAIL_PROVIDER || CONSOLE) {
    case CONSOLE:
      return env.NODE_ENV === "production" ? null : createConsoleSender();
    // case "resend": return createResendSender({ apiKey: env.RESEND_API_KEY, from: env.EMAIL_FROM });
    default:
      return null;
  }
}

/**
 * Development only: writes the email to the server log instead of sending it. This is the one
 * place that puts an email's text in a log message on purpose, so it refuses to run in
 * production even if it is wired in by mistake. One log call per line, because the logger
 * escapes line breaks. The logger also hides the token in the unsubscribe link.
 */
export function createConsoleSender(): EmailSender {
  return {
    async send({ to, subject, text }) {
      if (process.env.NODE_ENV === "production") throw new Error("The console email sender must not run in production.");
      const body = text.trimEnd().split("\n");
      const lines = [
        "preview only, not sent",
        `To: ${maskAddress(to)}`,
        `Subject: ${subject}`,
        ...body.map((line) => `| ${line}`.trimEnd()),
      ];
      lines.forEach((line) => log.info(line));
    },
  };
}

/** "ana@example.com" → "a***@example.com". Full addresses are never logged. */
export function maskAddress(address: string): string {
  const at = address.lastIndexOf("@");
  return at > 0 ? `${address[0]}***${address.slice(at)}` : "***";
}
