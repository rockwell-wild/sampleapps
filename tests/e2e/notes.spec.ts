import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("notes can be added and deleted on a record, and the timeline updates", async ({ page }) => {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "Search" });
  await dialog.getByRole("combobox").fill("ORD-0001");
  await expect(dialog.getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "ORD-0001" })).toBeVisible();

  const panel = page.getByTestId("activity-panel");
  await expect(panel.getByText("Created", { exact: true })).toBeVisible();
  await panel.getByLabel("Add a note").fill("Customer asked for a 12 month term");
  await panel.getByLabel("Add a note").press("Control+Enter");
  await expect(panel.getByText("Customer asked for a 12 month term")).toBeVisible();
  await expect(panel.getByLabel("Add a note")).toHaveValue("");

  const r = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(r.violations.map((v) => v.id)).toEqual([]);

  await panel.getByRole("button", { name: "Delete note" }).click();
  await expect(panel.getByText("Customer asked for a 12 month term")).toBeHidden();
});
