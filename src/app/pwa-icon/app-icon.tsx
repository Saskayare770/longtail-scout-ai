import { ImageResponse } from "next/og";

/**
 * The app icon (purple tile + rising line), drawn as a PNG for the manifest,
 * notifications and the iPhone home screen. Same artwork as the SVG favicon;
 * the literal colours are the brand gradient used there.
 */
export function appIconResponse(size: number, init?: { headers?: Record<string, string> }): ImageResponse {
  const mark = Math.round(size * 0.64);
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "linear-gradient(135deg, #a78bfa, #5b21b6)",
        }}
      >
        <svg width={mark} height={mark} viewBox="0 0 32 32">
          <path d="M6 23 L12 14.4 L17.2 18.8 L26 8" fill="none" stroke="#ffffff" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="26" cy="8" r="2.6" fill="#ffffff" />
        </svg>
      </div>
    ),
    { width: size, height: size, headers: init?.headers },
  );
}
