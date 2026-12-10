import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("saved views and bulk actions on the orders list", async ({ page }) => {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  const accounts = await (await page.request.get("/api/v1/accounts")).json();
  const accountId = accounts.data[0].id;
  const ids: string[] = [];
  for (let i = 0; i < 3; i++) {
    const o = await (await page.request.post("/api/v1/orders", { data: { accountId } })).json();
    ids.push(o.id);
    await page.request.post(`/api/v1/orders/${o.id}/lines`, {
      data: { productId: "pinecrest-analytics", qty: 10 + i, termMonths: 12 },
    });
  }
  const all = await (await page.request.get("/api/v1/orders")).json();
  const drafts = all.data.filter((o: { status: string }) => o.status === "draft").length;
  const third = all.data.find((o: { id: string }) => o.id === ids[2]).number as string;

  await page.goto("/quote-to-cash/orders");
  const table = page.getByTestId("orders-table");
  await expect(table.getByRole("row")).not.toHaveCount(0);
  const before = await table.getByRole("row").count();

  // saved view: search, save, clear, apply
  await page.getByLabel("Search orders in this demo session").fill(third);
  await page.getByTestId("views-menu").locator("summary").click();
  await page.getByLabel("Save the current view as").fill("Third order");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(table.getByRole("row")).toHaveCount(before);
  await page.getByRole("button", { name: "Third order", exact: true }).click();
  await expect(page.getByLabel("Search orders in this demo session")).toHaveValue(third);
  await expect(table.getByRole("row")).toHaveCount(2);
  await page.getByRole("button", { name: "Delete view Third order" }).click();
  await expect(page.getByRole("button", { name: "Third order", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Clear filters" }).click();

  // bulk: select everything, delete drafts only
  await page.getByLabel("Select all shown rows").check();
  const bar = page.getByTestId("bulk-bar");
  await expect(bar).toContainText(`${before - 1} selected`);
  const axe = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);
  await bar.getByRole("button", { name: "Delete drafts" }).click();
  await expect(bar.getByRole("alertdialog")).toContainText(`Move ${drafts} draft order`);
  await bar.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByTestId("bulk-result")).toContainText(`${drafts} moved to the recycle bin`);
  await expect(table.getByRole("row")).toHaveCount(before - drafts);

  // undo restores them
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText(`${drafts} restored.`)).toBeVisible();
  await page.reload();
  await expect(table.getByRole("row")).toHaveCount(before);
});
