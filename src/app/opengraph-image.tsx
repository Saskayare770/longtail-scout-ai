import { ImageResponse } from "next/og";

/**
 * The link-preview image (WhatsApp, Telegram, X, search results): the app
 * icon, name and what it does, on the dark brand background. Literal colours
 * because the image is drawn outside the page (they match --color-void,
 * --color-accent and the icon gradient in globals.css / app-icon.tsx).
 */
export const alt = "Longtail Scout AI: Solana token discovery with a transparent score and honest risk flags";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "72px 80px",
          background: "radial-gradient(circle at 85% 10%, #3b1f7a 0%, #121430 55%)",
          color: "#eef0ff",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 28 }}>
          <div
            style={{
              width: 112,
              height: 112,
              borderRadius: 28,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              background: "linear-gradient(135deg, #a78bfa, #5b21b6)",
            }}
          >
            <svg width={72} height={72} viewBox="0 0 32 32">
              <path d="M6 23 L12 14.4 L17.2 18.8 L26 8" fill="none" stroke="#ffffff" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
              <circle cx="26" cy="8" r="2.6" fill="#ffffff" />
            </svg>
          </div>
          <div style={{ display: "flex", fontSize: 64, fontWeight: 700, letterSpacing: -1.5 }}>Longtail Scout AI</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <div style={{ display: "flex", fontSize: 50, fontWeight: 700, lineHeight: 1.15, maxWidth: 980 }}>
            Find Solana tokens early, with the risks in plain sight.
          </div>
          <div style={{ display: "flex", fontSize: 30, color: "#b4a0ff" }}>
            1,500+ coins and fresh launches · transparent Longtail Score · AI research
          </div>
        </div>
        <div style={{ display: "flex", fontSize: 24, color: "#a3a8cf" }}>Research tool, not financial advice</div>
      </div>
    ),
    size,
  );
}
