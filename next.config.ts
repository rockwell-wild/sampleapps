import type { NextConfig } from "next";
import { apiCsp, cspHeaderName, familyTreeCsp, staticCsp } from "./lib/csp";

/**
 * Content-Security-Policy is enforced on every route (policies in lib/csp.ts). Dynamic pages
 * (/quote-to-cash, /api-panel) get theirs from proxy.ts because it carries a per-request nonce; everything
 * else is set here. The sources below are disjoint, so no response ever carries two policies.
 */
const STATIC_PAGES = "/((?!quote-to-cash|api-panel|api/|family-tree).*)";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  // Set only in Vercel builds. The BotID client loads a challenge script from a path that exists
  // only on Vercel, so it must never run in local or CI builds (the chat request would never be sent).
  env: { NEXT_PUBLIC_BOTID: process.env.VERCEL ? "1" : "0" },
  async headers() {
    return [
      {
        // Baseline hardening for every route. Later entries override earlier ones for the same key.
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(), payment=()",
          },
        ],
      },
      { source: STATIC_PAGES, headers: [{ key: cspHeaderName(), value: staticCsp }] },
      { source: "/api/:path*", headers: [{ key: cspHeaderName(), value: apiCsp }] },
      {
        source: "/family-tree",
        headers: [
          { key: cspHeaderName(), value: familyTreeCsp },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
