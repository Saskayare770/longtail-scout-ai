"use client";

import type { SessionUser } from "@/lib/auth/types";

/** Minimal shape of an injected Solana wallet (Phantom, Solflare, Backpack). Only signMessage is used — never transactions. */
interface SolanaWallet {
  connect(): Promise<unknown>;
  publicKey?: { toBase58(): string } | null;
  signMessage(message: Uint8Array, display?: "utf8"): Promise<{ signature: Uint8Array } | Uint8Array>;
}

export interface WalletOption {
  name: string;
  wallet: SolanaWallet;
}

type InjectedWindow = Window & {
  phantom?: { solana?: SolanaWallet & { isPhantom?: boolean } };
  solflare?: SolanaWallet & { isSolflare?: boolean };
  backpack?: SolanaWallet;
  solana?: SolanaWallet;
};

/** Wallet extensions installed in this browser. */
export function findWallets(): WalletOption[] {
  if (typeof window === "undefined") return [];
  const w = window as InjectedWindow;
  const options: WalletOption[] = [];
  if (w.phantom?.solana) options.push({ name: "Phantom", wallet: w.phantom.solana });
  if (w.solflare) options.push({ name: "Solflare", wallet: w.solflare });
  if (w.backpack) options.push({ name: "Backpack", wallet: w.backpack });
  if (options.length === 0 && w.solana) options.push({ name: "Solana wallet", wallet: w.solana });
  return options;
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
    throw new AuthError(`${option.name} did not connect. Open the extension and try again.`);
  }
  const address = option.wallet.publicKey?.toBase58();
  if (!address) throw new AuthError(`${option.name} did not share an address.`);
  const { nonce, message } = await postJson<{ nonce: string; message: string }>("/api/auth/wallet/nonce", { address });
  let signed: { signature: Uint8Array } | Uint8Array;
  try {
    signed = await option.wallet.signMessage(new TextEncoder().encode(message), "utf8");
  } catch {
    throw new AuthError("The signature was cancelled.");
  }
  const signature = signed instanceof Uint8Array ? signed : signed.signature;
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
