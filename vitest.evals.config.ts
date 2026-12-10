import { defineConfig } from "vitest/config";
import path from "node:path";

/**
 * Assistant evals (evals/assistant). Not part of `npm test`: they call the real model, so they run on a
 * schedule and on demand (.github/workflows/assistant-evals.yml). The environment is a local test
 * server's: in-memory store, no bot check, limits scaled for one process.
 */
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname),
      "server-only": path.resolve(__dirname, "tests/stubs/server-only.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["evals/**/*.eval.ts"],
    fileParallelism: false,
    testTimeout: 60 * 60 * 1000,
    env: {
      DEMO_PRELOAD: "0",
      ALLOW_MEMORY_STORE: "1",
      SESSION_SECRET: "eval-only-session-secret-not-for-production",
      CHAT_BOTID: "off",
      CHAT_ENABLED: "true",
      CHAT_DAILY_TOKEN_BUDGET: "2000000",
      RATE_LIMIT_MULTIPLIER: "100",
      ALLOW_CHAT_MOCK: process.env.EVAL_MODEL === "mock" ? "1" : "0",
    },
  },
});
