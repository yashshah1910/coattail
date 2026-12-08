import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Lets a second build (e.g. the demo recording) live beside the usual one.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // LiteSVM is a native module; load it from node_modules at runtime rather than bundling it.
  serverExternalPackages: ["litesvm"],
  // The sandbox's recorded state is read from disk by /api/rpc.
  outputFileTracingIncludes: { "/api/rpc": ["./src/snapshot/sandbox.bin.gz"] },
  // PostHog (US cloud) is reached through this site's own /ingest path; see instrumentation-client.ts.
  skipTrailingSlashRedirect: true,
  async rewrites() {
    return [
      { source: "/ingest/static/:path*", destination: "https://us-assets.i.posthog.com/static/:path*" },
      { source: "/ingest/array/:path*", destination: "https://us-assets.i.posthog.com/array/:path*" },
      { source: "/ingest/:path*", destination: "https://us.i.posthog.com/:path*" },
    ];
  },
};

export default nextConfig;
