import type { NextConfig } from "next";

const previewHost = process.env.FREECODE_PREVIEW_HOST;

// Baseline security headers for every response. A full Content-Security-Policy
// is deferred until real data providers and auth exist (it needs nonces for
// Next's inline scripts).
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), browsing-topics=()" },
];

// Clickjacking protection only in production: dev previews may embed the app
// in an iframe.
const productionOnlyHeaders =
  process.env.NODE_ENV === "production"
    ? [
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
      ]
    : [];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: [...securityHeaders, ...productionOnlyHeaders] }];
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
