import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("edit pricing on an order line: discount, preview, approval flag, save, lock after contract", async ({
  page,
}) => {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  const accounts = await (await page.request.get("/api/v1/accounts")).json();
  const order = await (
    await page.request.post("/api/v1/orders", { data: { accountId: accounts.data[0].id } })
  ).json();
  await page.request.post(`/api/v1/orders/${order.id}/lines`, {
    data: { productId: "pinecrest-analytics", qty: 120, termMonths: 12 },
  });
  await page.goto(`/quote-to-cash/orders/${order.id}`);
  await page.getByRole("button", { name: /Edit pricing for Pinecrest Analytics/ }).click();
  const dialog = page.getByRole("dialog", { name: /Pricing: Pinecrest/ });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("pricing-preview")).toBeVisible();

  await dialog.getByLabel("Negotiated discount (%)").fill("10");
  await dialog.getByLabel("Reason").fill("Competitive deal");
  await expect(dialog.getByText("Negotiated discount (10%)")).toBeVisible();
  // the new total is announced through a polite live region, not only drawn
  const announce = dialog.getByTestId("pricing-announce");
  await expect(announce).toHaveAttribute("role", "status");
  await expect(announce).toHaveText(/^New net total \S+/);
  const r = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(r.violations.map((v) => v.id)).toEqual([]);

  await dialog.getByLabel("Negotiated discount (%)").fill("25");
  await expect(dialog.getByText(/needs approval/).first()).toBeVisible();
  await dialog.getByLabel("Negotiated discount (%)").fill("50");
  await expect(dialog.getByRole("alert")).toContainText("discount 0 to 40%");
  await expect(announce).toHaveText("");
  await expect(dialog.getByRole("button", { name: /Save/ })).toBeDisabled();

  await dialog.getByLabel("Negotiated discount (%)").fill("10");
  await dialog.getByRole("button", { name: "Save pricing" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Deal terms edited")).toBeVisible();
  await page.getByText("Price trace", { exact: true }).click();
  await expect(
    page.getByRole("table").getByText("Negotiated discount (10%)").first(),
  ).toBeVisible();

  // once a contract exists, lines and pricing are locked, in the UI and in the API
  const contract = await (
    await page.request.post("/api/v1/contracts", { data: { orderId: order.id } })
  ).json();
  await page.reload();
  await expect(page.getByTestId("order-locked-note")).toContainText(contract.number);
  await expect(page.getByRole("link", { name: `Open ${contract.number}` })).toBeVisible();
  await expect(page.getByRole("button", { name: /Edit pricing/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Remove / })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Generate contract" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Add products" })).toHaveCount(0);
  const add = await page.request.post(`/api/v1/orders/${order.id}/lines`, {
    data: { productId: "pinecrest-analytics", qty: 5000, termMonths: 36 },
  });
  expect(add.status()).toBe(409);
  expect((await add.json()).error.code).toBe("order_locked");
  const r2 = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(r2.violations.map((v) => v.id)).toEqual([]);
  await page.goto(`/quote-to-cash/orders/${order.id}/sheet`);
  await expect(page.getByText("This order has a contract, so pricing is locked.")).toBeVisible();
});

test("edit pricing on a ramp and an uplift product", async ({ page }) => {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  const accounts = await (await page.request.get("/api/v1/accounts")).json();
  const order = await (
    await page.request.post("/api/v1/orders", { data: { accountId: accounts.data[0].id } })
  ).json();
  await page.request.post(`/api/v1/orders/${order.id}/lines`, {
    data: { productId: "tidewell-growth", qty: 200, termMonths: 36 },
  });
  await page.request.post(`/api/v1/orders/${order.id}/lines`, {
    data: { productId: "tidewell-vault", qty: 5, termMonths: 48 },
  });
  await page.goto(`/quote-to-cash/orders/${order.id}`);

  await page.getByRole("button", { name: /Edit pricing for Tidewell Growth/ }).click();
  const ramp = page.getByRole("dialog", { name: /Tidewell Growth/ });
  await ramp.getByLabel("Year 1 Quantity share (%)").fill("100");
  await expect(ramp.getByText(/edited for this deal/)).toBeVisible();
  await ramp.getByRole("button", { name: "Save pricing" }).click();
  await expect(ramp).toBeHidden();

  await page.getByRole("button", { name: /Edit pricing for Tidewell Data Vault/ }).click();
  const up = page.getByRole("dialog", { name: /Tidewell Data Vault/ });
  await up.getByLabel("Annual renewal uplift (%)").fill("3");
  await expect(up.getByText(/3% per renewal year \(edited/)).toBeVisible();
  await up.getByRole("button", { name: "Save pricing" }).click();
  await expect(up).toBeHidden();
});

test("ramp by quarter with a period discount, and quarterly billing", async ({ page }) => {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  const accounts = await (await page.request.get("/api/v1/accounts")).json();
  const order = await (
    await page.request.post("/api/v1/orders", { data: { accountId: accounts.data[0].id } })
  ).json();
  await page.request.post(`/api/v1/orders/${order.id}/lines`, {
    data: { productId: "tidewell-growth", qty: 200, termMonths: 36 },
  });
  await page.goto(`/quote-to-cash/orders/${order.id}`);
  await page.getByRole("button", { name: /Edit pricing for Tidewell Growth/ }).click();
  const dlg = page.getByRole("dialog", { name: /Tidewell Growth/ });

  await dlg.getByLabel("Set the ramp").selectOption("quarterly");
  await expect(
    dlg.getByRole("region", { name: "Ramp periods, scrollable" }).getByRole("row"),
  ).toHaveCount(13); // header plus 12 quarters
  await dlg.getByLabel("Y3 Q4 extra discount (%)").fill("25");
  await expect(dlg.getByText(/Period discounts \(1 of 12 periods\)/)).toBeVisible();
  await expect(dlg.getByText(/needs approval/).first()).toBeVisible();
  await dlg.getByLabel("Billing").selectOption("quarterly");
  await expect(dlg.getByTestId("invoice-schedule")).toContainText("Y1 Q1");
  await dlg.getByRole("button", { name: "Save, needs approval" }).click();
  await expect(dlg).toBeHidden();

  // the saved terms are kept, and the order now needs approval because of the period discount
  await expect(page.getByTestId("approval-card")).toContainText("Approval required");
  await page.getByRole("button", { name: /Edit pricing for Tidewell Growth/ }).click();
  const again = page.getByRole("dialog", { name: /Tidewell Growth/ });
  await expect(again.getByLabel("Set the ramp")).toHaveValue("quarterly");
  await expect(again.getByLabel("Y3 Q4 extra discount (%)")).toHaveValue("25");
  await expect(again.getByLabel("Billing")).toHaveValue("quarterly");
});
