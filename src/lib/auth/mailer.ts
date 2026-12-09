import "server-only";
import nodemailer, { type Transporter } from "nodemailer";

/**
 * Sends sign-in codes.
 *
 * Configured with SMTP_USER + SMTP_PASS (an app password of the Gmail account
 * created for the app — never the owner's personal Gmail), optionally
 * SMTP_HOST / SMTP_PORT (default Gmail, 465) and MAIL_FROM.
 *
 * Without SMTP settings, the code is written to the server terminal only when
 * AUTH_DEV_CODES=true AND the site is not public (SITE_URL unset) AND this is
 * not a production build (NODE_ENV !== "production") — for local testing.
 * Otherwise a missing mail setup is an error.
 */

/** True only for opt-in local testing: AUTH_DEV_CODES=true, SITE_URL unset and not a production build. */
export function devCodesAllowed(): boolean {
  return (
    process.env.NODE_ENV !== "production" &&
    !process.env.SITE_URL?.trim() &&
    process.env.AUTH_DEV_CODES?.trim() === "true"
  );
}

export class MailNotConfiguredError extends Error {
  constructor() {
    super("Email sign-in is not set up on this server yet.");
    this.name = "MailNotConfiguredError";
  }
}

function maskEmail(email: string): string {
  const [user, domain] = email.split("@");
  return `${user.slice(0, 1)}${"*".repeat(Math.max(1, user.length - 1))}@${domain}`;
}

/**
 * What may be logged about a failed send: nodemailer's error code and the
 * SMTP status only. Its message can quote the recipient address (and the
 * server's reply), so it is never logged.
 */
export function mailFailureSummary(error: unknown): string {
  const value = typeof error === "object" && error !== null ? (error as { code?: unknown; responseCode?: unknown }) : {};
  const code = typeof value.code === "string" && /^[A-Z][A-Z0-9_]{0,31}$/.test(value.code) ? value.code : "unknown";
  const status = typeof value.responseCode === "number" && Number.isInteger(value.responseCode) ? value.responseCode : null;
  return status === null ? `code ${code}` : `code ${code}, SMTP ${status}`;
}

/** SMTP timeouts, so a stalled mail server cannot hold the sign-in request past its maxDuration. */
export const SMTP_TIMEOUTS = { connectionTimeout: 8_000, greetingTimeout: 8_000, socketTimeout: 15_000 } as const;

let transport: Transporter | null = null;

export async function sendLoginCode(email: string, code: string): Promise<"sent" | "logged"> {
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.trim();
  if (!user || !pass) {
    // Opt-in local testing only: never in a production build, never when the site is public, never by default.
    if (!devCodesAllowed()) throw new MailNotConfiguredError();
    console.info(`[auth] Email is not set up (SMTP_USER/SMTP_PASS). Local testing only — sign-in code for ${maskEmail(email)}: ${code}`);
    return "logged";
  }
  transport ??= nodemailer.createTransport({
    host: process.env.SMTP_HOST?.trim() || "smtp.gmail.com",
    port: Number(process.env.SMTP_PORT) || 465,
    secure: (Number(process.env.SMTP_PORT) || 465) === 465,
    // On other ports (e.g. 587) upgrade with STARTTLS or fail: the password never goes over plain text.
    requireTLS: true,
    auth: { user, pass },
    ...SMTP_TIMEOUTS,
  });
  const from = process.env.MAIL_FROM?.trim() || `Longtail Scout <${user}>`;
  await transport.sendMail({
    from,
    to: email,
    subject: `${code} is your Longtail Scout sign-in code`,
    text: [
      `Your sign-in code is ${code}.`,
      "",
      "It expires in 10 minutes and works once. If you didn't ask for it, you can ignore this email.",
      "",
      "Koodhkaaga gelitaanka waa " + code + ". Wuxuu dhacayaa 10 daqiiqo kadib.",
    ].join("\n"),
  });
  return "sent";
}
