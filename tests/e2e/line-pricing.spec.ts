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
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(r.violations.map((v) => v.id)).toEqual([]);

  await dialog.getByLabel("Negotiated discount (%)").fill("25");
  await expect(dialog.getByText(/needs approval/).first()).toBeVisible();
  await dialog.getByLabel("Negotiated discount (%)").fill("50");
  await expect(dialog.getByRole("alert")).toContainText("discount 0 to 40%");
  await expect(dialog.getByRole("button", { name: /Save/ })).toBeDisabled();

  await dialog.getByLabel("Negotiated discount (%)").fill("10");
  await dialog.getByRole("button", { name: "Save pricing" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Deal terms edited")).toBeVisible();
  await page.getByText("Price trace", { exact: true }).click();
  await expect(page.getByText("Negotiated discount (10%)")).toBeVisible();

  // once a contract exists, pricing is locked
  await page.request.post("/api/v1/contracts", { data: { orderId: order.id } });
  await page.reload();
  await expect(page.getByRole("button", { name: /Edit pricing/ })).toHaveCount(0);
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
  await ramp.getByLabel("Year 1").fill("100");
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
