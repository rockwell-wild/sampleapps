import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV !== "production";

/**
 * The Family Tree page holds user-entered data in the browser only. This policy makes that
 * enforceable by the browser: the page can only talk to its own origin (no third party hosts, no
 * form posts elsewhere, no framing), so even a bug could not send data to another site. Same-origin
 * is still allowed because Next itself needs it (and Vercel Analytics sends page views only).
 */
const familyTreeCsp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src 'self'${isDev ? " ws: wss:" : ""}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

/**
 * Report-only for the rest of the site: browsers log what a policy would block without blocking it,
 * so it can be checked on real pages before it is enforced. Inline scripts stay allowed because
 * Next.js emits inline bootstrap scripts; the policy still blocks foreign script hosts, foreign
 * connections, plugins, framing and foreign form posts.
 */
const appCspReportOnly = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src 'self'${isDev ? " ws: wss:" : ""}`,
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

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
          { key: "Content-Security-Policy-Report-Only", value: appCspReportOnly },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(), payment=()",
          },
        ],
      },
      {
        source: "/family-tree",
        headers: [
          { key: "Content-Security-Policy", value: familyTreeCsp },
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
