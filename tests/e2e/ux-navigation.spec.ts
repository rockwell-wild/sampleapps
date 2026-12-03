import { expect, test } from "@playwright/test";

test("catalog tiles are visible immediately and the whole tile opens the product", async ({
  page,
}) => {
  await page.goto("/quote-to-cash/catalog", { waitUntil: "domcontentloaded" });
  const tiles = page.getByRole("list", { name: "Products" }).getByRole("listitem");
  await expect(tiles).toHaveCount(15);
  const tile = tiles.first();
  await tile.scrollIntoViewIfNeeded(); // tiles now lead with art and can be taller than the viewport
  const box = (await tile.boundingBox())!;
  // Click the tile's empty lower-right corner, not the title.
  await page.mouse.click(box.x + box.width - 24, box.y + box.height - 24);
  await expect(page).toHaveURL(/\/quote-to-cash\/catalog\/[\w-]+$/);
});

test("journey bar shows the current step and one clear next action", async ({ page }) => {
  await page.goto("/quote-to-cash/catalog");
  const bar = page.getByTestId("journey-bar");
  await expect(bar.getByRole("link", { name: /Catalog/ })).toHaveAttribute("aria-current", "step");
  await bar.getByRole("link", { name: "Review your orders" }).click();
  await expect(page).toHaveURL(/\/orders$/);
  await expect(
    page.getByTestId("journey-bar").getByRole("link", { name: "Go to contracts" }),
  ).toBeVisible();
});

test("adding to an order offers a large Go to order button", async ({ page }) => {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  await page.goto("/quote-to-cash/catalog/marlowe-care");
  await page.getByRole("button", { name: "Add to order" }).click();
  const banner = page.getByTestId("added-banner");
  await expect(banner).toBeVisible();
  const go = banner.getByRole("link", { name: "Go to order" });
  expect((await go.boundingBox())!.height).toBeGreaterThanOrEqual(40);
  await go.click();
  await expect(page).toHaveURL(/\/orders\/ord_/);
});

test("earlier accounts can be listed, reopened, and new ones created", async ({ page }) => {
  await page.goto("/quote-to-cash/account");
  const name = page.getByLabel("Company name");
  await expect(name).not.toHaveValue("");
  const first = await name.inputValue();
  const list = page.getByRole("list", { name: "Accounts in this session" });
  await expect.poll(() => list.getByRole("listitem").count()).toBeGreaterThan(0);
  const before = await list.getByRole("listitem").count();

  await page.getByRole("button", { name: "New account" }).click();
  await expect.poll(() => list.getByRole("listitem").count()).toBe(before + 1);
  await expect(name).not.toHaveValue(first);

  await list
    .getByRole("button", { name: new RegExp(first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) })
    .click();
  await expect(name).toHaveValue(first);
  // The choice sticks on other pages and after reload.
  await page.reload();
  await expect(name).toHaveValue(first);
});
