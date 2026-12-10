import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("example data: the multi-currency portfolio and the 240 line order", async ({ page }) => {
  await page.goto("/quote-to-cash/settings");
  const axe = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);

  await page.getByRole("button", { name: "Load multi-currency portfolio" }).click();
  await expect(page).toHaveURL(/\/quote-to-cash\/orders$/);
  const rollup = page.getByTestId("currency-rollup");
  await expect(rollup).toContainText("JPY");
  await expect(rollup).toContainText("EUR");
  await expect(rollup).toContainText("GBP");
  await expect(rollup).toContainText("at fixed demo rates");
  // yen has no minor units
  await expect(rollup.getByText(/^¥[\d,]+$/).first()).toBeVisible();

  // a renewal task was derived and a manual one was added
  await page.goto("/quote-to-cash/tasks");
  await expect(page.getByText("Prepare a 3 year renewal quote").first()).toBeVisible();

  // the second load is refused politely
  await page.goto("/quote-to-cash/settings");
  await page.getByRole("button", { name: "Load multi-currency portfolio" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "already loaded" })).toBeVisible();

  await page.getByRole("button", { name: "Load a 240 line order" }).click();
  await expect(page).toHaveURL(/\/orders\/ord_[a-z0-9]+\/sheet$/);
  await expect(page.getByTestId("sheet-stats").getByText("240", { exact: true })).toBeVisible();
});

test("example data: closed-won deals, waiting contracts and amendments", async ({ page }) => {
  await page.goto("/quote-to-cash/settings");
  await page.getByRole("button", { name: "Load closed-won deals" }).click();
  await expect(page).toHaveURL(/\/quote-to-cash\/contracts$/);
  const table = page.getByRole("table", { name: "Contracts in this demo session" });
  await expect(table.getByText("In Review").first()).toBeVisible();
  await expect(table.getByText("Approved").first()).toBeVisible();
  await expect(table.getByText("Active").first()).toBeVisible();

  await page.goto("/quote-to-cash/amendments");
  const amds = page.getByRole("table", { name: /Amendments/ });
  await expect(amds.getByText("Applied").first()).toBeVisible();
  await expect(amds.getByText("Draft").first()).toBeVisible();
});
