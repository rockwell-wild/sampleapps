import type { NextConfig } from "next";
import { apiCsp, cspHeaderName, familyTreeCsp, staticCsp } from "./lib/csp";

/**
 * Content-Security-Policy is enforced on every route (policies in lib/csp.ts). Every path starts with
 * the static policy, and the rules after it replace it for their own paths: the API, the Family Tree,
 * and the dynamic pages (/quote-to-cash, /api-panel), whose nonce policy proxy.ts sets per request and
 * which replaces any policy set here. A baseline on every path, rather than an exclusion list, means a
 * path next to the app's own (an unknown subpath, a suffix, other letter case) can never fall through
 * with no policy: header rules here ignore letter case, the proxy matcher does not.
 */
const ALL_PATHS = "/:path*";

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
      { source: ALL_PATHS, headers: [{ key: cspHeaderName(), value: staticCsp }] },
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
  // The public evals pages read the committed results and scenarios from disk at request time.
  outputFileTracingIncludes: {
    "/quote-to-cash/evals/**": [
      "./evals/results/latest.json",
      "./evals/results/traces/**/*.json",
      "./evals/scenarios/*.json",
    ],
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
