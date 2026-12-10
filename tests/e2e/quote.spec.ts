import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("printable quote: customer, lines, totals, draft note until discounts are approved", async ({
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
      data: { productId: "pinecrest-analytics", qty: 120, termMonths: 12 },
    })
  ).json();
  await page.request.patch(`/api/v1/orders/${order.id}/lines/${withLine.lines[0].id}`, {
    data: { discountBps: 3000, discountReason: "Competitive" },
  });

  await page.goto(`/quote-to-cash/orders/${order.id}`);
  await page.getByRole("link", { name: "Quote", exact: true }).click();
  const doc = page.getByTestId("quote-document");
  await expect(doc).toContainText("Pinecrest Analytics Seat");
  await expect(doc).toContainText("Prepared for");
  await expect(doc).toContainText("Net total");
  await expect(doc).not.toContainText("Margin");
  await expect(page.getByTestId("quote-draft-note")).toContainText("not approved yet");
  const axe = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);

  await page.request.post(`/api/v1/orders/${order.id}/approval`, { data: { action: "request" } });
  await page.request.post(`/api/v1/orders/${order.id}/approval`, { data: { action: "approve" } });
  await page.reload();
  await expect(doc).toContainText("Pinecrest Analytics Seat");
  await expect(page.getByTestId("quote-draft-note")).toHaveCount(0);

  // print view hides the app chrome and keeps the document
  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("navigation", { name: "Quote-to-Cash" })).toBeHidden();
  await expect(doc).toBeVisible();
});
