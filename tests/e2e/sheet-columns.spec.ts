import { expect, test } from "@playwright/test";

test("pricing sheet: custom columns, billing and uplift edits, header discounts", async ({
  page,
}) => {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  const accounts = await (await page.request.get("/api/v1/accounts")).json();
  const order = await (
    await page.request.post("/api/v1/orders", { data: { accountId: accounts.data[0].id } })
  ).json();
  await page.goto(`/quote-to-cash/orders/${order.id}/sheet`);
  await page.getByRole("button", { name: "Paste rows" }).click();
  await page.getByLabel("Rows to import").fill("TW-VAULT, 5, 48\nPC-ANL, 10, 12\nHW-GW, 2");
  await page.getByRole("button", { name: "Import rows" }).click();
  await expect(page.getByTestId("sheet-stats")).toContainText("3");

  // add the uplift, billing and category columns
  await page.getByRole("button", { name: "Columns" }).click();
  const dlg = page.getByRole("dialog", { name: "Columns" });
  await dlg.getByLabel("Renewal uplift %").check();
  await dlg.getByLabel("Billing", { exact: true }).check();
  await dlg.getByLabel("Category").check();
  await dlg.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("columnheader", { name: /Renewal uplift/ })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("columnheader", { name: /Renewal uplift/ })).toBeVisible();

  // quarterly billing on the 48 month line, through the cell editor
  const cell = page.getByRole("gridcell", { name: "Annual" }).first();
  await cell.dblclick();
  await page.getByRole("textbox", { name: /^Billing, line 1/ }).fill("quarterly");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("gridcell", { name: "Quarterly" })).toBeVisible({ timeout: 15_000 });

  // grand total discount
  await page.getByRole("button", { name: "Discounts" }).click();
  const d = page.getByRole("dialog", { name: "Header discounts" });
  await d.getByLabel("Discount %").fill("10");
  await d.getByRole("button", { name: "Apply discount" }).click();
  await expect(d).toBeHidden({ timeout: 15_000 });
  await expect(page.getByRole("gridcell", { name: "10%" }).first()).toBeVisible();
});
