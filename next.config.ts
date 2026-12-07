import type { NextConfig } from "next";

const previewHost = process.env.FREECODE_PREVIEW_HOST;

const nextConfig: NextConfig = {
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
