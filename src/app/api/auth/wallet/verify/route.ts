import type { NextRequest } from "next/server";
import { finishSignIn, parseIntent } from "@/app/api/auth/finish";
import { verifySolanaSignature } from "@/lib/auth/crypto";
import { authLimits } from "@/lib/auth/limits";
import { getCurrentUser } from "@/lib/auth/session";
import { consumeWalletNonce } from "@/lib/auth/store";
import { isWalletAddress } from "@/lib/auth/validate";
import { db } from "@/lib/db/client";
import { clientNetwork, jsonError, readJsonRequest } from "@/lib/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/auth/wallet/verify { address, nonce, signature, intent?: "signin" | "link" }
 *
 * Checks the signature over the exact message stored for that nonce (used
 * once, 5 min, bound to the address). "signin" (default) signs into the
 * wallet's own account, creating it on first use, and replaces any session
 * this browser had. "link" adds the wallet to the signed-in account (401
 * without a session; 409 when another account owns the wallet or this
 * account already has a different one). Answers { user, created }.
 */
export async function POST(request: NextRequest) {
  const body = await readJsonRequest(request, 2_048);
  if (!body.ok) return body.response;
  const value = body.value as { address?: unknown; nonce?: unknown; signature?: unknown; intent?: unknown } | null;
  const address = value?.address;
  const nonce = value?.nonce;
  const signature = value?.signature;
  if (!isWalletAddress(address) || typeof nonce !== "string" || nonce.length > 100 || typeof signature !== "string" || signature.length > 200) {
    return jsonError(400, "Missing or malformed sign-in data.");
  }
  const intent = parseIntent(value?.intent);
  if (!intent) return jsonError(400, "Unknown sign-in intent.");

  const hit = authLimits.hit(`wallet-verify:ip:${clientNetwork(request)}`, 30, 15 * 60_000);
  if (!hit.ok) return jsonError(429, "Too many sign-in attempts. Wait a few minutes.", {}, hit.retryAfterSeconds);

  // Linking needs a session; check before the nonce is used up.
  const current = intent === "link" ? await getCurrentUser() : null;
  if (intent === "link" && !current) return jsonError(401, "Sign in first.");

  const client = await db();
  const message = await consumeWalletNonce(client, nonce, address);
  if (!message) return jsonError(410, "This sign-in request expired. Try again.");
  if (!verifySolanaSignature(address, message, signature)) return jsonError(401, "The signature does not match this wallet.");
  return finishSignIn(client, { wallet: address }, intent, current);
}
