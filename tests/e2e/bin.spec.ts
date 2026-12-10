import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

async function axe(page: Page) {
  const r = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`),
  ).toEqual([]);
}

async function newOrder(page: Page) {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  const acc = (await (await page.request.get("/api/v1/accounts")).json()).data.at(-1);
  const o = await (
    await page.request.post("/api/v1/orders", { data: { accountId: acc.id } })
  ).json();
  await page.request.post(`/api/v1/orders/${o.id}/lines`, {
    data: { productId: "pinecrest-analytics", qty: 50, termMonths: 12 },
  });
  return o as { id: string; number: string };
}

test.describe("recycle bin", () => {
  test("delete an order, undo from the toast, delete again, restore from the bin", async ({
    page,
  }) => {
    const o = await newOrder(page);
    await page.goto(`/quote-to-cash/orders/${o.id}`);
    await page.getByRole("button", { name: `Delete ${o.number}` }).click();
    const dialog = page.getByRole("dialog", { name: `Delete ${o.number}?` });
    await expect(dialog).toContainText("recycle bin");
    await axe(page);
    await dialog.getByRole("button", { name: "Move to recycle bin" }).click();

    await expect(page).toHaveURL(/\/quote-to-cash\/orders$/);
    await expect(page.getByTestId("toast")).toContainText(`${o.number} moved to the recycle bin`);
    await expect(page.getByRole("link", { name: o.number })).toHaveCount(0);

    // Undo puts it back
    await page.getByTestId("toast").getByRole("button", { name: "Undo" }).click();
    await page.reload();
    await expect(page.getByRole("link", { name: o.number })).toBeVisible();

    // delete again and restore from the bin page
    await page.goto(`/quote-to-cash/orders/${o.id}`);
    await page.getByRole("button", { name: `Delete ${o.number}` }).click();
    await page.getByRole("button", { name: "Move to recycle bin" }).click();
    await page
      .getByRole("navigation", { name: "Quote-to-Cash" })
      .getByRole("link", { name: "Recycle bin" })
      .click();
    const bin = page.getByTestId("bin-table");
    await expect(bin.getByRole("row", { name: new RegExp(o.number) })).toBeVisible();
    await axe(page);
    await bin.getByRole("button", { name: `Restore ${o.number}` }).click();
    await expect(page.getByTestId("bin-empty")).toBeVisible();
    await page.goto(`/quote-to-cash/orders/${o.id}`);
    await expect(page.getByRole("heading", { level: 1, name: o.number })).toBeVisible();
  });

  test("a deleted record is gone everywhere, and delete forever and empty bin are permanent after confirmation", async ({
    page,
  }) => {
    const a = await newOrder(page);
    const b = await newOrder(page);
    for (const o of [a, b]) {
      expect((await page.request.delete(`/api/v1/orders/${o.id}`)).status()).toBe(200);
      expect((await page.request.get(`/api/v1/orders/${o.id}`)).status()).toBe(404);
    }
    await page.goto("/quote-to-cash/bin");
    const bin = page.getByTestId("bin-table");
    await expect(bin.getByRole("row")).toHaveCount(3);

    await bin.getByRole("button", { name: `Delete forever ${a.number}` }).click();
    const dialog = page.getByRole("dialog", { name: `Delete ${a.number} for good?` });
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(bin.getByRole("row")).toHaveCount(3);
    await bin.getByRole("button", { name: `Delete forever ${a.number}` }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete forever" }).click();
    await expect(bin.getByRole("row")).toHaveCount(2);

    await page.getByRole("button", { name: "Empty recycle bin" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete forever" }).click();
    await expect(page.getByTestId("bin-empty")).toBeVisible();
  });

  test("the seeded active order cannot be deleted, and the UI says why", async ({ page }) => {
    await page.goto("/quote-to-cash/account"); // a fresh session seeds the sample history here
    await expect(page.getByLabel("Company name")).not.toHaveValue("");
    await page.goto("/quote-to-cash/orders");
    await page.getByRole("link", { name: "ORD-0001" }).click();
    // active orders do not offer Delete at all
    await expect(page.getByRole("button", { name: /^Delete ORD-0001/ })).toHaveCount(0);
    const orders = (await (await page.request.get("/api/v1/orders")).json()).data;
    const active = orders.find((o: { status: string }) => o.status === "active");
    const res = await page.request.delete(`/api/v1/orders/${active.id}`);
    expect(res.status()).toBe(409);
    expect((await res.json()).error.code).toBe("not_deletable");
  });
});
