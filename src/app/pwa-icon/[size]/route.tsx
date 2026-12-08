import { appIconResponse } from "@/app/pwa-icon/app-icon";

const SIZES = new Set([96, 192, 512]);

/** GET /pwa-icon/<96|192|512> — PNG app icons for the manifest and notifications. */
export async function GET(_request: Request, { params }: { params: Promise<{ size: string }> }) {
  const size = Number((await params).size);
  if (!SIZES.has(size)) return new Response("Not found", { status: 404 });
  return appIconResponse(size, { headers: { "cache-control": "public, max-age=604800" } });
}

export function generateStaticParams() {
  return [...SIZES].map((size) => ({ size: String(size) }));
}
