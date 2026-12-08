import { createHash, createHmac, createPublicKey, randomBytes, randomInt, timingSafeEqual, verify } from "node:crypto";

/**
 * Small crypto helpers for sign-in. Node's built-in crypto only — no secrets
 * are logged, and every comparison of secret material is constant-time.
 */

/** URL-safe random token (session ids, nonces). */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** Six-digit login code, uniformly random (leading zeros kept). */
export function sixDigitCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

/** Keyed hash of a login code, bound to the email it was sent to. */
export function hashLoginCode(code: string, email: string, secret: string): string {
  return createHmac("sha256", secret).update(`login-code:${email}:${code}`).digest("hex");
}

/** Constant-time equality for two hex strings of the same length. */
export function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
}

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** Decodes a base58 string (Solana addresses, signatures). Returns null on invalid input. */
export function base58Decode(value: string): Uint8Array | null {
  if (!value || value.length > 128) return null;
  let number = BigInt(0);
  for (const char of value) {
    const digit = BASE58.indexOf(char);
    if (digit < 0) return null;
    number = number * BigInt(58) + BigInt(digit);
  }
  const bytes: number[] = [];
  while (number > BigInt(0)) {
    bytes.push(Number(number % BigInt(256)));
    number /= BigInt(256);
  }
  for (const char of value) {
    if (char !== "1") break;
    bytes.push(0);
  }
  return Uint8Array.from(bytes.reverse());
}

/** DER prefix that wraps a raw 32-byte Ed25519 public key as SPKI. */
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

/**
 * Verifies a Solana wallet signature (Ed25519) of `message` by `address`
 * (base58 public key). `signature` is base58 or base64 (wallets differ).
 */
export function verifySolanaSignature(address: string, message: string, signature: string): boolean {
  const publicKey = base58Decode(address);
  if (!publicKey || publicKey.length !== 32) return false;
  let signatureBytes = base58Decode(signature);
  if (!signatureBytes || signatureBytes.length !== 64) {
    const fromBase64 = /^[A-Za-z0-9+/=_-]{80,100}$/.test(signature) ? Buffer.from(signature, "base64") : null;
    signatureBytes = fromBase64 && fromBase64.length === 64 ? new Uint8Array(fromBase64) : null;
  }
  if (!signatureBytes) return false;
  try {
    const key = createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(publicKey)]), format: "der", type: "spki" });
    return verify(null, Buffer.from(message, "utf8"), key, Buffer.from(signatureBytes));
  } catch {
    return false;
  }
}
