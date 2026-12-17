import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: [
    "@bookon/adapters",
    "@bookon/core",
    "@bookon/db",
    "@bookon/email",
    "@bookon/payments",
  ],
  // PGlite ships WebAssembly and is only used in tests, so keep it out of the bundle.
  serverExternalPackages: ["@electric-sql/pglite", "web-push", "sharp", "stripe"],
  poweredByHeader: false,
  // Share pictures read their fonts and logo from disk, so ship them with those routes.
  outputFileTracingIncludes: {
    "/s/**": ["./src/fonts/**", "./src/app/icon.svg"],
    "/news/**": ["./src/fonts/**", "./src/app/icon.svg"],
  },
  // Coaching was removed in Milestone 29: its old addresses go to the home page, not an error.
  // Temporary redirects, so browsers don't remember them if these addresses are ever used again.
  async redirects() {
    return [
      "/coaches",
      "/coaches/:path*",
      "/coaching",
      "/coaching/:path*",
      "/coach",
      "/coach/:path*",
      "/lessons/:path*",
      "/sessions/:path*",
      "/calendar/:path*",
      "/golf/golf-lessons-perth",
    ].map((source) => ({ source, destination: "/", permanent: false }));
  },
  async headers() {
    return [
      {
        // Browsers must always check for a new service worker.
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache" },
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
        ],
      },
    ];
  },
};

export default nextConfig;
