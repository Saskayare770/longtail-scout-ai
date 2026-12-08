/** Normalised email, or null when it is not a plausible address. */
export function normaliseEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  if (email.length > 254) return null;
  return /^[^\s@<>()[\]\\,;:"]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,24}$/.test(email) && !email.includes("..") ? email : null;
}

/** Solana address shape (base58, 32–44 chars). */
export function isWalletAddress(value: unknown): value is string {
  return typeof value === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value);
}

/** Display name: trimmed, control characters removed, 1–40 characters; null clears it. */
export function normaliseName(value: unknown): { ok: true; value: string | null } | { ok: false } {
  if (value === null || value === "") return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false };
  const name = value.replace(/[\u0000-\u001f\u007f-\u009f]/g, "").replace(/\s+/g, " ").trim();
  if (!name) return { ok: true, value: null };
  return name.length <= 40 ? { ok: true, value: name } : { ok: false };
}

/** The exact message a wallet signs to sign in (SIWS-style; proves ownership only, moves nothing). */
export function walletSignInMessage(input: { origin: string; address: string; nonce: string; issuedAt: string; expiresAt: string }): string {
  return [
    `${new URL(input.origin).host} wants you to sign in with your Solana account:`,
    input.address,
    "",
    "Sign in to Longtail Scout. This signature only proves you own this wallet. It does not send a transaction, move funds or cost a fee.",
    "",
    `URI: ${input.origin}`,
    `Nonce: ${input.nonce}`,
    `Issued At: ${input.issuedAt}`,
    `Expiration Time: ${input.expiresAt}`,
  ].join("\n");
}
