import { defineConfig } from "vitest/config";
import path from "node:path";

/** The deal desk eval runner (scripts/evals/run.ts), run through vitest for the app's aliases. See cli.mjs. */
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname),
      "server-only": path.resolve(__dirname, "tests/stubs/server-only.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["scripts/evals/run.ts"],
    testTimeout: 6 * 60 * 60 * 1000,
    env: {
      DEMO_PRELOAD: "0",
      ALLOW_MEMORY_STORE: "1",
      SESSION_SECRET: "eval-secret-eval-secret-eval-secret-1",
    },
  },
});
