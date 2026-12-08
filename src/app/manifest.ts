import type { MetadataRoute } from "next";

/**
 * Web app manifest: lets phones install the app on the home screen. On iPhone
 * that is also what enables alert notifications (iOS 16.4+ allows Web Push
 * only for installed web apps).
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Longtail Scout AI",
    short_name: "Longtail Scout",
    description: "Solana long-tail token discovery with a transparent score, risk flags and price alerts.",
    id: "/",
    start_url: "/",
    scope: "/",
    display: "standalone",
    // Manifest colours must be literal values; they match the dark theme's void/panel tokens.
    background_color: "#121430",
    theme_color: "#121430",
    icons: [
      { src: "/pwa-icon/192", sizes: "192x192", type: "image/png" },
      { src: "/pwa-icon/512", sizes: "512x512", type: "image/png" },
      { src: "/pwa-icon/512", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
