import type { NextRequest } from "next/server";
import { getAvatar } from "@/lib/auth/store";
import { db } from "@/lib/db/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const notFound = () => new Response(null, { status: 404, headers: { "cache-control": "no-store" } });

/**
 * GET /api/avatar/:id?v=<version> — a user's profile photo. Served with its
 * sniffed type, no sniffing by the browser, and a locked-down CSP so the
 * bytes can only be shown as an image.
 *
 * Caching: only a request whose `v` matches the stored version (the value in
 * avatarUrl, which changes on every upload) may be cached for a day, and only
 * by the browser (`private`: no shared CDN copy outlives a removed photo);
 * any other URL must revalidate (ETag), so a replaced or removed photo is
 * never served from a long-lived cache. Missing photos are 404 and never cached.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return notFound();
  const avatar = await getAvatar(await db(), id);
  if (!avatar) return notFound();

  const version = String(avatar.updatedAt);
  const etag = `"${version}"`;
  const current = request.nextUrl.searchParams.get("v") === version;
  const headers = {
    "cache-control": current ? "private, max-age=86400, immutable" : "no-cache",
    etag,
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'; sandbox",
  };
  if (request.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
  return new Response(Buffer.from(avatar.bytes), {
    headers: { ...headers, "content-type": avatar.type, "content-disposition": "inline" },
  });
}
