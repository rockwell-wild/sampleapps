import { expect, test } from "@playwright/test";

test("smart price cites won deals; target price offers options", async ({ page }) => {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  const loaded = await page.request.post("/api/v1/samples", { data: { kind: "deals" } });
  expect(loaded.ok()).toBe(true);
  const accounts = await (await page.request.get("/api/v1/accounts")).json();
  const order = await (
    await page.request.post("/api/v1/orders", { data: { accountId: accounts.data[0].id } })
  ).json();
  await page.goto(`/quote-to-cash/orders/${order.id}/sheet`);
  await page.getByRole("button", { name: "Paste rows" }).click();
  await page.getByLabel("Rows to import").fill("PC-ANL, 200, 12\nTW-GROW, 150, 36");
  await page.getByRole("button", { name: "Import rows" }).click();
  await expect(page.getByTestId("sheet-stats")).toContainText("2");

  // the buttons sit next to Add 100 sample lines
  await expect(page.getByRole("button", { name: "Add 100 sample lines" })).toBeVisible();
  await page.getByRole("button", { name: "Smart Price" }).click();
  const dlg = page.getByRole("dialog", { name: "Smart Price" });
  await expect(dlg.getByTestId("smart-evidence")).toContainText("prior won deals", {
    timeout: 15_000,
  });
  await dlg.getByRole("button", { name: "Apply to the order" }).click();
  await expect(dlg).toBeHidden({ timeout: 15_000 });

  // an out-of-reach target shows the closest in-policy price and a relaxed option
  await page.getByRole("button", { name: "Target price" }).click();
  const t = page.getByRole("dialog", { name: "Target price" });
  await t.getByLabel(/Target net total/).fill("1000");
  await t.getByRole("button", { name: "Find prices" }).click();
  await expect(t.getByTestId("plan-best-within-floor")).toBeVisible({ timeout: 15_000 });
});
