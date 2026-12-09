import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { OG_IMAGE_ALT } from "@/lib/seo";

/**
 * The link-preview image (WhatsApp, Telegram, X, search results): the
 * owner's logo, the name and what the app does, on the dark brand background.
 * Literal colours because the image is drawn outside the page (they match
 * --color-void and --color-accent in globals.css). Built once at build time,
 * so the logo is read from public/brand/ on disk.
 */
export const alt = OG_IMAGE_ALT;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function OpenGraphImage() {
  const logo = await readFile(join(process.cwd(), "public", "brand", "icon-512.png"));
  const logoSrc = `data:image/png;base64,${logo.toString("base64")}`;
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          gap: 56,
          padding: "64px 72px",
          background: "radial-gradient(circle at 85% 10%, #3b1f7a 0%, #121430 55%)",
          color: "#eef0ff",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", height: "100%", flex: 1 }}>
          <div style={{ display: "flex", fontSize: 60, fontWeight: 700, letterSpacing: -1.5 }}>Longtail Scout AI</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
            <div style={{ display: "flex", fontSize: 46, fontWeight: 700, lineHeight: 1.15 }}>
              Find Solana tokens early, with the risks in plain sight.
            </div>
            <div style={{ display: "flex", fontSize: 27, color: "#b4a0ff" }}>
              1,500+ coins and fresh launches · transparent Longtail Score · AI research
            </div>
          </div>
          <div style={{ display: "flex", fontSize: 22, color: "#a3a8cf" }}>Research tool, not financial advice</div>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element -- ImageResponse renders plain <img>, not next/image. */}
        <img src={logoSrc} width={380} height={380} alt="" style={{ borderRadius: 48, boxShadow: "0 0 80px rgba(124,58,237,0.55)" }} />
      </div>
    ),
    size,
  );
}
