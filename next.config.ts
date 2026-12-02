import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  // Set only in Vercel builds. The BotID client loads a challenge script from a path that exists
  // only on Vercel, so it must never run in local or CI builds (the chat request would never be sent).
  env: { NEXT_PUBLIC_BOTID: process.env.VERCEL ? "1" : "0" },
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
