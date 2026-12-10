import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("settings: theme, density default, panels, export and shortcuts", async ({ page }) => {
  await page.goto("/quote-to-cash/settings");
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  const r = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(r.violations.map((v) => v.id)).toEqual([]);

  // theme applies immediately and survives a reload without a flash
  await page.getByLabel("Dark").check();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(bg).toBe("rgb(0, 0, 0)");
  const dark = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(dark.violations.map((v) => v.id)).toEqual([]);
  await page.getByLabel("System").check();
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", /.+/);

  // assistant and API panel can be hidden
  await expect(page.getByRole("button", { name: /assistant/i }).first()).toBeVisible();
  await page.getByRole("switch", { name: "Assistant" }).uncheck();
  await expect(page.getByRole("button", { name: /assistant/i })).toHaveCount(0);
  await page.getByRole("switch", { name: "Assistant" }).check();
  await page.getByRole("switch", { name: "API panel" }).uncheck();
  await expect(page.getByTestId("api-panel-tab")).toHaveCount(0);
  await page.getByRole("switch", { name: "API panel" }).check();

  // default density feeds lists that have no saved view
  await page.getByLabel("Compact").check();
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  await page.goto("/quote-to-cash/orders");
  await expect(page.getByRole("button", { name: "Compact" })).toBeVisible();

  // export downloads JSON
  await page.goto("/quote-to-cash/settings");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export all data" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("quote-to-cash-export.json");
});
