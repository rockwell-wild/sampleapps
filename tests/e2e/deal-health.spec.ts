import { expect, test } from "@playwright/test";

test("deal health: slide a discount, see the approval path, apply it", async ({ page }) => {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  const accountId = /acc_[a-z0-9]{8}/.exec(page.url())![0];
  const order = await (await page.request.post("/api/v1/orders", { data: { accountId } })).json();
  await page.request.post(`/api/v1/orders/${order.id}/lines`, {
    data: { productId: "pinecrest-analytics", qty: 120, termMonths: 12 },
  });
  await page.goto(`/quote-to-cash/orders/${order.id}`);
  const panel = page.getByTestId("deal-health");
  const range = panel.getByLabel("Discount on every line");
  const result = panel.getByTestId("health-result");
  await expect(result).toHaveAttribute("data-path", "none");

  await range.fill("1500");
  await expect(result).toHaveAttribute("data-path", "review");
  await expect(panel.getByTestId("health-path")).toContainText("Contract needs approval");
  await range.fill("2500");
  await expect(result).toHaveAttribute("data-path", "approval");

  // Nothing saved yet.
  let saved = await (await page.request.get(`/api/v1/orders/${order.id}`)).json();
  expect(saved.lines[0].adjust).toBeUndefined();

  await range.fill("1500");
  await panel.getByRole("button", { name: "Apply to all lines" }).click();
  await expect(panel.getByRole("button", { name: "Apply to all lines" })).toBeDisabled();
  saved = await (await page.request.get(`/api/v1/orders/${order.id}`)).json();
  expect(saved.lines[0].adjust.discountBps).toBe(1500);
});
