import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

/** Review finding P2-16: list pages say they are loading, a failed load can be retried, and a missing page is a 404. */

const LISTS: Array<[string, string, RegExp]> = [
  ["/quote-to-cash/orders", "/api/v1/orders", /Loading orders/],
  ["/quote-to-cash/contracts", "/api/v1/contracts", /Loading contracts/],
  ["/quote-to-cash/amendments", "/api/v1/amendments", /Loading amendments/],
  ["/quote-to-cash/assets", "/api/v1/assets", /Loading assets/],
  ["/quote-to-cash/tasks", "/api/v1/tasks", /Loading tasks/],
  ["/quote-to-cash/obligations", "/api/v1/obligations", /Loading obligations/],
  ["/quote-to-cash/bin", "/api/v1/bin", /Loading the recycle bin/],
];

for (const [page_, api, loading] of LISTS) {
  test(`${page_} shows loading, then a retryable error`, async ({ page }) => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let fail = true;
    await page.route(
      (url) => url.pathname === api,
      async (route) => {
        await held;
        if (fail)
          await route.fulfill({
            status: 503,
            json: { error: { code: "down", message: "Service unavailable" } },
          });
        else await route.continue();
      },
    );
    await page.goto(page_);
    await expect(page.getByTestId("list-loading")).toHaveText(loading);
    release();
    const err = page.getByTestId("list-error");
    await expect(err).toBeVisible();
    await expect(page.getByTestId("list-loading")).toHaveCount(0);
    fail = false;
    await err.getByRole("button", { name: "Retry" }).click();
    await expect(err).toHaveCount(0);
    await expect(page.getByTestId("list-loading")).toHaveCount(0);
  });
}

test("an unknown product is a 404 inside the app, with a way back", async ({ page }) => {
  const res = await page.goto("/quote-to-cash/catalog/no-such-product");
  expect(res?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Catalog" }).last()).toBeVisible();
  await expect(page.getByTestId("run-as")).toBeVisible(); // the shell is still there
  const r = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(r.violations.map((v) => v.id)).toEqual([]);
});

test("an unknown Quote-to-Cash path is the same 404, inside the app", async ({ page }) => {
  const res = await page.goto("/quote-to-cash/no-such-page/deeper");
  expect(res?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await expect(page.getByTestId("run-as")).toBeVisible();
});

test("an unknown URL outside the apps is a 404 with a way home", async ({ page }) => {
  const res = await page.goto("/no-such-page");
  expect(res?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await expect(page.getByRole("link", { name: "All sample apps" })).toBeVisible();
});
