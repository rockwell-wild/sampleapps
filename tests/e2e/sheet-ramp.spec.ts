import { expect, test } from "@playwright/test";

test("pricing sheet: break a ramp out by quarter and set quantity and discount per period", async ({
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
  await page.getByLabel("Rows to import").fill("PC-ANL, 10, 12\nTW-GROW, 200, 36");
  await page.getByRole("button", { name: "Import rows" }).click();
  await expect(page.getByTestId("sheet-stats")).toContainText("2");

  // no panel on a non-ramp line; select the ramp line
  await expect(page.getByTestId("ramp-panel")).toBeHidden();
  await page.getByRole("gridcell", { name: /Tidewell Growth Plan/ }).click();
  const panel = page.getByTestId("ramp-panel");
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("table", { name: /Priced periods/ })).toContainText("Year 3");

  // quarterly ramp with a deeper discount in the last quarter
  await panel.getByLabel("Set the ramp").selectOption("quarterly");
  await expect(panel.getByLabel("Y3 Q4 extra discount (%)")).toBeVisible();
  await panel.getByLabel("Y3 Q4 extra discount (%)").fill("12");
  await panel.getByRole("button", { name: "Apply ramp" }).click();
  await expect(panel.getByRole("table", { name: /Priced periods/ })).toContainText("Y3 Q4", {
    timeout: 15_000,
  });
  await expect(panel.getByRole("button", { name: "Apply ramp" })).toBeDisabled({ timeout: 15_000 });

  // reset returns to the yearly catalog ramp
  await panel.getByRole("button", { name: "Reset to catalog" }).click();
  await expect(panel.getByRole("table", { name: /Priced periods/ })).not.toContainText("Y3 Q4", {
    timeout: 15_000,
  });
  await page.getByRole("button", { name: "Ramp breakout" }).click();
  await expect(panel).toBeHidden();
});
