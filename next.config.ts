import type { NextConfig } from "next";

const previewHost = process.env.FREECODE_PREVIEW_HOST;

// Baseline security headers for every response. The Content-Security-Policy
// (per-request nonce) is set in src/proxy.ts.
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), browsing-topics=()" },
];

// Production only: dev previews embed the app in an iframe and run on plain http.
const productionOnlyHeaders =
  process.env.NODE_ENV === "production"
    ? [
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
      ]
    : [];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Token logos load straight from CoinGecko's CDN; the /_next/image optimizer
  // stays off so the server never fetches or transcodes third-party images.
  // Which logo URLs reach a page is controlled by safeImageUrl (images.ts).
  images: { unoptimized: true },
  async headers() {
    return [
      { source: "/:path*", headers: [...securityHeaders, ...productionOnlyHeaders] },
      // The service worker must update as soon as a new version ships.
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache" }] },
    ];
  },
  // Browsers and crawlers ask for /favicon.ico on their own: answer with the 96px PNG icon instead of a 404.
  async rewrites() {
    return [{ source: "/favicon.ico", destination: "/pwa-icon/96" }];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // Dev mode is reached through several hostnames: the cloud preview host, and
  // localhost/127.0.0.1 when checking the app with a headless browser. Next 16
  // blocks cross-origin dev resources by default, which also blocks the HMR
  // client — without this, hydration never completes in `next dev`.
  allowedDevOrigins: [
    ...(previewHost ? [previewHost] : []),
    "localhost",
    "127.0.0.1",
  ],
  // Stop Next from rewriting the project's AGENTS.md notes on every dev boot.
  agentRules: false,
};

export default nextConfig;
