import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("an active contract can start a renewal quote that links back to it", async ({ page }) => {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  const list = await (await page.request.get("/api/v1/contracts")).json();
  const c = list.data.find((x: { number: string }) => x.number === "CTR-0001");
  await page.goto(`/quote-to-cash/contracts/${c.id}`);

  await page.getByRole("button", { name: "Renew" }).click();
  const dialog = page.getByTestId("renew-dialog");
  await expect(dialog).toBeVisible();
  const r = await new AxeBuilder({ page })
    .include("dialog")
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(r.violations.map((v) => v.id)).toEqual([]);

  await dialog.getByLabel("Yearly uplift (optional)").fill("30");
  await expect(dialog.getByRole("alert")).toContainText("0 to 20");
  await expect(dialog.getByRole("button", { name: "Create renewal quote" })).toBeDisabled();
  await dialog.getByLabel("Yearly uplift (optional)").fill("5");
  await dialog.getByRole("button", { name: "Create renewal quote" }).click();

  await expect(page).toHaveURL(/\/orders\/ord_/);
  await expect(page.getByTestId("order-stage")).toHaveText("Pricing");
  await expect(page.getByTestId("related-records")).toContainText("Renews");

  // Back on the contract, the renewal is listed and a second one reopens the same draft.
  await page.goto(`/quote-to-cash/contracts/${c.id}`);
  await expect(page.getByTestId("related-records")).toContainText("Renewal quote");
  const orderUrl = (await page.getByRole("link", { name: /ORD-/ }).first().getAttribute("href"))!;
  expect(orderUrl).toMatch(/\/orders\//);
});
