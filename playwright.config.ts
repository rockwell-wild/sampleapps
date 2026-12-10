import { defineConfig, devices } from "@playwright/test";

const PORT = 3100;

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    // Sandbox-only override; CI uses the standard `playwright install` browser.
    launchOptions: {
      ...(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {}),
      // Software WebGL so the 3D viewer can be tested in headless Chromium.
      args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
    },
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? `http://127.0.0.1:${PORT}`,
    trace: "off",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: process.env.PLAYWRIGHT_BASE_URL
    ? undefined
    : {
        command: `npm run build && npx next start -p ${PORT}`,
        url: `http://127.0.0.1:${PORT}`,
        reuseExistingServer: !process.env.CI,
        timeout: 240_000,
        env: {
          ALLOW_MEMORY_STORE: "1",
          SESSION_SECRET: "test-secret-test-secret-test-secret-123",
          RATE_LIMIT_MULTIPLIER: "100",
          // Every test starts from a blank session; production preloads example data.
          DEMO_PRELOAD: "0",
          // Every success body is checked against its documented schema (lib/api/responses).
          API_CHECK_RESPONSES: "1",
          // Scripted assistant model and no bot check: test server only (both are ignored on Vercel).
          ALLOW_CHAT_MOCK: "1",
          CHAT_BOTID: "off",
        },
      },
});
