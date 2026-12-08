"use client";

import type { SessionUser } from "@/lib/auth/types";
import { mergeWallets, signatureBytes, standardWalletRegistry, type SolanaWallet } from "@/components/account/wallet-standard";

/** A wallet that can sign in: only `connect` and `signMessage` are ever called — never transactions. */
export interface WalletOption {
  name: string;
  wallet: SolanaWallet;
}

type InjectedWindow = Window & {
  phantom?: { solana?: unknown };
  solflare?: unknown;
  backpack?: unknown;
  solana?: unknown;
};

/** An injected provider that has the two methods sign-in uses; anything else is ignored. */
function injected(read: () => unknown): SolanaWallet | null {
  try {
    const candidate = read() as Partial<SolanaWallet> | null | undefined;
    if (!candidate || typeof candidate !== "object") return null;
    return typeof candidate.connect === "function" && typeof candidate.signMessage === "function"
      ? (candidate as SolanaWallet)
      : null;
  } catch {
    return null;
  }
}

/**
 * Wallets available in this browser: injected providers (Phantom, Solflare,
 * Backpack extensions or in-app browsers) first, then Wallet Standard wallets
 * with a name not listed yet. The generic `window.solana` is a last resort.
 */
export function findWallets(): WalletOption[] {
  if (typeof window === "undefined") return [];
  const w = window as InjectedWindow;
  const options: WalletOption[] = [];
  const named: Array<[string, () => unknown]> = [
    ["Phantom", () => w.phantom?.solana],
    ["Solflare", () => w.solflare],
    ["Backpack", () => w.backpack],
  ];
  for (const [name, read] of named) {
    const wallet = injected(read);
    if (wallet) options.push({ name, wallet });
  }
  const standard = standardWalletRegistry()?.wallets() ?? [];
  if (options.length === 0 && standard.length === 0) {
    const generic = injected(() => w.solana);
    if (generic) options.push({ name: "Solana wallet", wallet: generic });
  }
  return mergeWallets(options, standard);
}

export class AuthError extends Error {}

/** Same-origin JSON call; a non-2xx answer becomes an AuthError carrying the server message. */
export async function requestJson<T>(method: "POST" | "PATCH" | "DELETE", url: string, body: unknown = {}): Promise<T> {
  const response = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok) throw new AuthError(data?.error ?? "Something went wrong. Try again.");
  return data as T;
}

const postJson = <T,>(url: string, body: unknown) => requestJson<T>("POST", url, body);

export function requestEmailCode(email: string): Promise<{ ok: true }> {
  return postJson("/api/auth/email/start", { email });
}

export interface SignInResult {
  user: SessionUser;
  /** True when this sign-in created a new account. */
  created: boolean;
}

/** "signin" starts a session for that email's or wallet's own account; "link" adds it to the signed-in account. */
export type AuthIntent = "signin" | "link";

export function verifyEmailCode(email: string, code: string, intent: AuthIntent = "signin"): Promise<SignInResult> {
  return postJson<SignInResult>("/api/auth/email/verify", { email, code, intent });
}

/** Signature bytes from either answer shape: bare bytes or `{ signature }`. */
function signatureOf(signed: unknown): Uint8Array | null {
  const wrapped = typeof signed === "object" && signed !== null && !ArrayBuffer.isView(signed);
  return signatureBytes(wrapped ? (signed as { signature?: unknown }).signature : signed);
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/**
 * Connects the wallet, asks the server for a one-time message, has the wallet
 * sign it (no transaction, no fee) and sends the signature back. Signs in, or
 * links the wallet when already signed in.
 */
export async function signInWithWallet(option: WalletOption, intent: AuthIntent = "signin"): Promise<SignInResult> {
  try {
    await option.wallet.connect();
  } catch {
    throw new AuthError(`${option.name} did not connect. Unlock the wallet and try again.`);
  }
  let address: string | undefined;
  try {
    address = option.wallet.publicKey?.toBase58();
  } catch {
    address = undefined;
  }
  if (!address) throw new AuthError(`${option.name} did not share an address.`);
  const { nonce, message } = await postJson<{ nonce: string; message: string }>("/api/auth/wallet/nonce", { address });
  let signature: Uint8Array | null;
  try {
    signature = signatureOf(await option.wallet.signMessage(new TextEncoder().encode(message), "utf8"));
  } catch {
    throw new AuthError("The signature was cancelled.");
  }
  if (!signature) throw new AuthError(`${option.name} did not return a signature.`);
  return postJson<SignInResult>("/api/auth/wallet/verify", { address, nonce, signature: toBase64(signature), intent });
}

const AVATAR_SIDE = 256;
const PHOTO_INPUT_MAX_BYTES = 20 * 1024 * 1024;

function canvasBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/**
 * Crops a photo to a centred square and redraws it at 256×256 (WebP, or JPEG
 * where WebP encoding is missing). Redrawing also drops metadata such as GPS
 * location, so only the pixels leave the browser.
 */
export async function resizeToAvatar(file: File): Promise<Blob> {
  if (!file.type.startsWith("image/")) throw new AuthError("Choose an image file.");
  if (file.size > PHOTO_INPUT_MAX_BYTES) throw new AuthError("That photo is too large (max 20 MB).");
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new AuthError("This image could not be read. Try a PNG, JPEG or WebP photo.");
  }
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = AVATAR_SIDE;
  canvas.height = AVATAR_SIDE;
  const context = canvas.getContext("2d");
  if (!context) throw new AuthError("This browser cannot resize photos.");
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, AVATAR_SIDE, AVATAR_SIDE);
  bitmap.close();
  let blob = await canvasBlob(canvas, "image/webp", 0.86);
  if (!blob || blob.type !== "image/webp") blob = await canvasBlob(canvas, "image/jpeg", 0.86);
  if (!blob) throw new AuthError("This browser cannot resize photos.");
  return blob;
}

export async function uploadAvatar(photo: Blob): Promise<SessionUser> {
  const response = await fetch("/api/me/avatar", { method: "POST", headers: { "content-type": photo.type }, body: photo });
  const data = (await response.json().catch(() => null)) as { user?: SessionUser; error?: string } | null;
  if (!response.ok || !data?.user) throw new AuthError(data?.error ?? "The photo could not be saved. Try again.");
  return data.user;
}
