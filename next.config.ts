import type { NextConfig } from "next";
import { REPORTING_ENDPOINTS, apiCsp, cspHeaderName, familyTreeCsp, staticCsp } from "./lib/csp";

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
  env: {
    NEXT_PUBLIC_BOTID: process.env.VERCEL ? "1" : "0",
    // Inlined into proxy.ts too, so its nonce policy uses the same header name as the rules below,
    // which are fixed at build time (lib/csp.ts, cspHeaderName).
    CSP_REPORT_ONLY: process.env.CSP_REPORT_ONLY === "1" ? "1" : "0",
  },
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
          // HTTPS only for two years, subdomains included. Browsers ignore it over plain HTTP (local runs).
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
          // No other site's window can keep a handle on ours. The pop-out API panel is same-origin, so it
          // keeps its link to the app.
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
        ],
      },
      {
        source: ALL_PATHS,
        headers: [
          { key: cspHeaderName(), value: staticCsp },
          // Names the endpoint `report-to csp` refers to. The Family Tree policy has no `report-to`, so
          // the header is inert there.
          { key: "Reporting-Endpoints", value: REPORTING_ENDPOINTS },
        ],
      },
      {
        source: "/api/:path*",
        headers: [
          { key: cspHeaderName(), value: apiCsp },
          // API responses are for this site's own pages: another site cannot load them as a resource.
          { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
        ],
      },
      {
        // A hand-off review link is a capability: its id must not leave in a Referer header.
        source: "/quote-to-cash/review/:id",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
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
      "./docs/deal-desk-agent.md",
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
