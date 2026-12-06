import type { NextConfig } from "next";

// PostHog is served from our own origin under /ingest (see src/lib/posthog-client.ts), so ad and
// tracker blockers don't drop events, replays or the recorder script.
const posthogRegion = /\/\/us\./i.test(process.env.NEXT_PUBLIC_POSTHOG_HOST ?? "") ? "us" : "eu";

const nextConfig: NextConfig = {
  // PostHog's API paths end in a slash (/e/, /s/, /flags/); don't redirect them.
  skipTrailingSlashRedirect: true,
  experimental: {
    agentUpgrade: "security",
  },
  images: {
    formats: ["image/avif", "image/webp"],
    // The defaults plus 1440: a 680px photo on a 2x screen needs ~1,360 device px, and the next default is 1920.
    deviceSizes: [640, 750, 828, 1080, 1200, 1440, 1920, 2048, 3840],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // The old sub-pages are sections of the one page now. Next keeps the hash in Location (308).
  async redirects() {
    return [
      { source: "/services", destination: "/#services", permanent: true },
      { source: "/how-it-works", destination: "/#how-it-works", permanent: true },
      { source: "/why-nivar", destination: "/#compare", permanent: true },
    ];
  },
  async rewrites() {
    return [
      { source: "/ingest/static/:path*", destination: `https://${posthogRegion}-assets.i.posthog.com/static/:path*` },
      { source: "/ingest/array/:path*", destination: `https://${posthogRegion}-assets.i.posthog.com/array/:path*` },
      { source: "/ingest/:path*", destination: `https://${posthogRegion}.i.posthog.com/:path*` },
    ];
  },
};

export default nextConfig;
