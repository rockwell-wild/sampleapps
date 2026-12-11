import AxeBuilder from "./axe";
import { expect, test } from "@playwright/test";

test("a discount over 20% blocks the contract until requested and approved", async ({ page }) => {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  const accounts = await (await page.request.get("/api/v1/accounts")).json();
  const order = await (
    await page.request.post("/api/v1/orders", { data: { accountId: accounts.data[0].id } })
  ).json();
  const withLine = await (
    await page.request.post(`/api/v1/orders/${order.id}/lines`, {
      data: { productId: "pinecrest-analytics", qty: 120, termMonths: 12 },
    })
  ).json();
  await page.request.patch(`/api/v1/orders/${order.id}/lines/${withLine.lines[0].id}`, {
    data: { discountBps: 3000, discountReason: "Competitive" },
  });

  await page.goto(`/quote-to-cash/orders/${order.id}`);
  const card = page.getByTestId("approval-card");
  await expect(card).toContainText("Approval required");
  const generate = page.getByRole("button", { name: "Generate contract" });
  await expect(generate).toBeDisabled();
  const axe = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);

  await card.getByLabel("Comment (optional)").fill("Switching vendors");
  await card.getByRole("button", { name: "Request approval" }).click();
  await expect(card).toContainText("Awaiting approval");
  await expect(generate).toBeDisabled();

  await card.getByRole("button", { name: "Approve" }).click();
  await expect(card).toContainText("Approved");
  await expect(generate).toBeDisabled();
  await page.getByRole("button", { name: "Finalize order" }).click();
  await expect(generate).toBeEnabled();

  // the decision is on the timeline
  await expect(page.getByText("Discounts approved").first()).toBeVisible();

  await generate.click();
  await expect(page).toHaveURL(/\/contracts\/ctr_/);
});

test("a per-period ramp discount over 20% shows its real percent and the price waterfall", async ({
  page,
}) => {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  const accounts = await (await page.request.get("/api/v1/accounts")).json();
  const order = await (
    await page.request.post("/api/v1/orders", { data: { accountId: accounts.data[0].id } })
  ).json();
  const withLine = await (
    await page.request.post(`/api/v1/orders/${order.id}/lines`, {
      data: { productId: "tidewell-growth", qty: 200, termMonths: 36 },
    })
  ).json();
  await page.request.patch(`/api/v1/orders/${order.id}/lines/${withLine.lines[0].id}`, {
    data: { periodDiscountBps: [0, 1000, 2500], discountReason: "Ramp deal" },
  });

  await page.goto(`/quote-to-cash/orders/${order.id}`);
  const card = page.getByTestId("approval-card");
  await expect(card).toContainText("Approval required");
  await expect(card).toContainText("25.0% off in year 3");
  await expect(card).not.toContainText("0.0% off");

  await page.getByText("Price trace").first().click();
  await expect(page.getByRole("img", { name: /waterfall/i }).first()).toBeVisible();

  // the pricing sheet and the quote show the per-period discounts, not a blank
  await page.goto(`/quote-to-cash/orders/${order.id}/sheet`);
  await expect(page.getByText("0 / 10 / 25%").first()).toBeVisible();
});
