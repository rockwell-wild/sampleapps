import type { TestType } from "@playwright/test";

let n = 0;

/**
 * Makes every test in a spec its own visitor for the per-IP limits. The assistant's daily token budget
 * is per IP (40,000), and the whole suite would otherwise share one address, so a chat test late in the
 * run could be refused because of earlier ones. Off Vercel the server reads `x-real-ip`; each test gets
 * a private address unique to its worker and its order there.
 */
export function ownVisitor(test: TestType<any, any>) {
  test.beforeEach(async ({ page }, info) => {
    n += 1;
    await page.setExtraHTTPHeaders({
      "x-real-ip": `10.${info.workerIndex % 250}.${Math.floor(n / 250) % 250}.${(n % 250) + 1}`,
    });
  });
}
