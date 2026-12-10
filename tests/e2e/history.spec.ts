import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("field history lists what changed on an account and an order, with old and new values", async ({
  page,
}) => {
  await page.goto("/quote-to-cash/account");
  const name = page.getByLabel("Company name");
  await expect(name).not.toHaveValue("");
  const original = await name.inputValue();
  await name.fill("Brightwater Holdings");
  await page.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByRole("status").filter({ hasText: /saved/i }).first()).toBeVisible();

  const history = page.getByTestId("field-history");
  await history.locator("summary").click();
  const row = history.getByRole("row", { name: /Company name/ });
  await expect(row).toContainText(original);
  await expect(row).toContainText("Brightwater Holdings");
  await expect(row).toContainText("You");
  const axe = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);

  // an order: add a line and discount it, then see both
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
    data: { discountBps: 1500, discountReason: "Competitive" },
  });
  await page.goto(`/quote-to-cash/orders/${order.id}`);
  const oh = page.getByTestId("field-history");
  await oh.locator("summary").click();
  await expect(oh.getByRole("row", { name: /Line added/ })).toContainText(
    "Pinecrest Analytics Seat",
  );
  await expect(oh.getByRole("row", { name: /Discount/ }).filter({ hasText: "15%" })).toBeVisible();
});
