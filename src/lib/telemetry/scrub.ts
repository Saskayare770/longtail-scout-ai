/**
 * Error-message scrubbing. Pure (runs in the browser before a report is sent
 * and again on the server before it is stored). Removes anything that could
 * identify a person or carry a secret: emails, URLs beyond their host, query
 * strings, IP addresses, long hex strings and long token-like strings
 * (session tokens, base58 mints/wallets, JWT parts, UUIDs). The result is
 * whitespace-collapsed and at most MAX_MESSAGE_LENGTH characters.
 */

export const MAX_MESSAGE_LENGTH = 300;

/** Upper bound on what the regexes ever look at. */
const RAW_CAP = 4_000;

const URL_PATTERN = /\b[a-z][a-z0-9+.-]{1,15}:\/\/[^\s"'<>()]+/gi;
const URL_PARTS = /^([a-z][a-z0-9+.-]*:\/\/)([^/?#]*)([\s\S]*)$/i;
const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
/** "?…" attached to a path or word ("/token/x?a=1", "route?q"), not a lone question mark. */
const QUERY_PATTERN = /([\w/.\]-])\?[\w%.~+=&-][^\s"'<>]*/g;
const IPV4_PATTERN = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const IPV6_CANDIDATE = /(?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}/gi;
const HEX_PATTERN = /\b(?:0x)?[0-9a-f]{16,}\b/gi;
const TOKEN_CANDIDATE = /[A-Za-z0-9_+=-]{20,}/g;

function scrubUrl(url: string): string {
  const parts = URL_PARTS.exec(url);
  if (!parts) return "[url]";
  // Drop any user:password@ and keep only the host: paths can carry ids.
  const host = parts[2].replace(/^[^@]*@/, "");
  return `${parts[1].toLowerCase()}${host}${parts[3] ? "/…" : ""}`;
}

function scrubIpv6(candidate: string): string {
  const colons = candidate.split(":").length - 1;
  const hasHex = /[0-9a-f]/i.test(candidate);
  return hasHex && (candidate.includes("::") || colons >= 3) ? "[ip]" : candidate;
}

function scrubToken(candidate: string): string {
  const mixed = /\d/.test(candidate) && /[A-Za-z]/.test(candidate);
  return mixed || candidate.length >= 32 ? "[token]" : candidate;
}

/** Scrubs and truncates one error message. Non-strings become "". */
export function scrubMessage(raw: unknown, max = MAX_MESSAGE_LENGTH): string {
  if (typeof raw !== "string" || raw.length === 0) return "";
  let text = raw.length > RAW_CAP ? raw.slice(0, RAW_CAP) : raw;
  text = text
    .replace(URL_PATTERN, scrubUrl)
    .replace(EMAIL_PATTERN, "[email]")
    .replace(QUERY_PATTERN, "$1?[query]")
    .replace(IPV4_PATTERN, "[ip]")
    .replace(IPV6_CANDIDATE, scrubIpv6)
    .replace(HEX_PATTERN, "[hex]")
    .replace(TOKEN_CANDIDATE, scrubToken)
    .replace(/\s+/g, " ")
    .trim();
  if (text.length > max) text = `${text.slice(0, max - 1).trimEnd()}…`;
  return text;
}

/**
 * The message as used in the fingerprint: digits collapsed, so "took 1500 ms"
 * and "took 2100 ms" are the same error.
 */
export function fingerprintMessage(scrubbed: string): string {
  return scrubbed.replace(/\d+/g, "#").toLowerCase();
}

/** Error class name ("TypeError"), or "Error" when missing or odd. */
export function errorKind(name: unknown): string {
  return typeof name === "string" && /^[A-Za-z_$][\w$]{0,39}$/.test(name) ? name : "Error";
}

/** Next's opaque error digest when it looks like one, else null. */
export function cleanDigest(digest: unknown): string | null {
  return typeof digest === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(digest) ? digest : null;
}

/**
 * Next uses thrown errors for control flow (notFound(), redirect(), dynamic
 * bail-outs). They are not failures and are never recorded.
 */
export function isFrameworkSignal(digest: unknown, message: unknown): boolean {
  const values = [digest, message].filter((value): value is string => typeof value === "string");
  return values.some(
    (value) =>
      value.indexOf("NEXT_") === 0 ||
      value.indexOf("BAILOUT_TO_CLIENT_SIDE_RENDERING") === 0 ||
      value.indexOf("DYNAMIC_SERVER_USAGE") === 0,
  );
}
