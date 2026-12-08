import type { NextRequest } from "next/server";
import { randomToken } from "@/lib/auth/crypto";
import { authLimits } from "@/lib/auth/limits";
import { NONCE_TTL_MS, storeWalletNonce } from "@/lib/auth/store";
import { isWalletAddress, walletSignInMessage } from "@/lib/auth/validate";
import { db } from "@/lib/db/client";
import { clientNetwork, jsonError, jsonOk, readJsonRequest, siteOrigin } from "@/lib/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/auth/wallet/nonce { address } — the one-time message the wallet should sign.
 *
 * The domain in the message is this site's own trusted origin (SITE_URL, or a
 * local/preview host in development) — never taken from Host or
 * X-Forwarded-Host, so another site's backend cannot obtain a message naming
 * its own domain and replay the victim's signature here.
 */
export async function POST(request: NextRequest) {
  const body = await readJsonRequest(request, 512);
  if (!body.ok) return body.response;
  const address = (body.value as { address?: unknown } | null)?.address;
  if (!isWalletAddress(address)) return jsonError(400, "That is not a Solana wallet address.");

  const origin = siteOrigin(request);
  if (!origin) return jsonError(403, "Wallet sign-in is only available on this site's own address.");

  const hit = authLimits.hit(`wallet-nonce:ip:${clientNetwork(request)}`, 30, 15 * 60_000);
  if (!hit.ok) return jsonError(429, "Too many sign-in attempts. Wait a few minutes.", {}, hit.retryAfterSeconds);

  const nonce = randomToken(16);
  const now = Date.now();
  const message = walletSignInMessage({
    origin,
    address,
    nonce,
    issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + NONCE_TTL_MS).toISOString(),
  });
  await storeWalletNonce(await db(), nonce, address, message, now);
  return jsonOk({ nonce, message });
}
