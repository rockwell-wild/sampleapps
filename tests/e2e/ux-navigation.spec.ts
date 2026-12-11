import { expect, test } from "@playwright/test";

test("catalog tiles are visible immediately and the whole tile opens the product", async ({
  page,
}) => {
  await page.goto("/quote-to-cash/catalog", { waitUntil: "domcontentloaded" });
  const tiles = page.getByRole("list", { name: "Products" }).getByRole("listitem");
  await expect(tiles).toHaveCount(21);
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
  await expect(bar.getByRole("link", { name: /Configure/ })).toHaveAttribute(
    "aria-current",
    "step",
  );
  await bar.getByRole("link", { name: "Review your orders" }).click();
  await expect(page).toHaveURL(/\/orders$/);
  await expect(
    page
      .getByTestId("journey-bar")
      .getByRole("link", { name: /Order/, includeHidden: false })
      .first(),
  ).toHaveAttribute("aria-current", "step");
});

test("adding to the cart offers a large Go to cart button, and the cart prices it at once", async ({
  page,
}) => {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  await page.goto("/quote-to-cash/catalog/marlowe-care");
  await page.getByRole("button", { name: "Add to cart" }).click();
  await expect(page.getByTestId("added-banner")).toBeVisible();
  const go = page.getByTestId("product-cart").getByRole("button", { name: "Go to cart" });
  expect((await go.boundingBox())!.height).toBeGreaterThanOrEqual(40);
  await go.click();
  await expect(page).toHaveURL(/\/orders\/ord_[a-z0-9]+\/sheet$/);
  await expect(page.getByText("Added 1 line from the catalog to the cart.")).toBeVisible();
  await expect(page.getByTestId("sheet-cart")).toHaveCount(0);
  await expect(page.getByRole("grid")).toContainText("Marlowe Care Plan");
});

test("a new order from the account never flashes a later step", async ({ page }) => {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  // An earlier order in pricing leaves its stage in the guide.
  const accountId = /acc_[a-z0-9]{8}/.exec(page.url())![0];
  const old = await (await page.request.post("/api/v1/orders", { data: { accountId } })).json();
  await page.request.post(`/api/v1/orders/${old.id}/lines`, {
    data: { productId: "marlowe-care", qty: 250, termMonths: 12 },
  });
  await page.goto(`/quote-to-cash/orders/${old.id}`);
  await expect(page.getByTestId("order-stage")).toHaveText("In the cart");
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  // Record every step the bar marks as current while the new order loads.
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { __steps: string[] }).__steps = seen;
    new MutationObserver(() => {
      const cur = document.querySelector('[data-testid="journey-bar"] [aria-current="step"]');
      if (cur?.textContent) seen.push(cur.textContent);
    }).observe(document.body, { subtree: true, childList: true, attributes: true });
  });
  await page.getByRole("button", { name: "Start an order" }).click();
  await expect(page).toHaveURL(/\/orders\/ord_/);
  await expect(page.getByTestId("order-stage")).toHaveText("Proposal");
  const steps = await page.evaluate(() => (window as unknown as { __steps: string[] }).__steps);
  expect(steps.some((s) => /Price/.test(s))).toBe(false);
});

test("accounts open as a list, then a record; new accounts open their record", async ({ page }) => {
  // The legacy link lands on a record, and the nav goes to the list.
  await page.goto("/quote-to-cash/account");
  const name = page.getByLabel("Company name");
  await expect(name).not.toHaveValue("");
  await expect(page).toHaveURL(/\/quote-to-cash\/accounts\/acc_/);
  const first = await name.inputValue();
  await page
    .getByRole("navigation", { name: "Quote-to-Cash" })
    .getByRole("link", { name: "Accounts" })
    .click();
  await expect(page).toHaveURL(/\/quote-to-cash\/accounts$/);
  const table = page.getByTestId("accounts-table");
  await expect(table.getByRole("link", { name: first })).toBeVisible();
  const before = await table.getByRole("row").count();

  await page.getByRole("button", { name: "New account" }).click();
  await expect(page).toHaveURL(/\/quote-to-cash\/accounts\/acc_/);
  await expect(name).not.toHaveValue(first);

  await page.goBack();
  await expect.poll(() => table.getByRole("row").count()).toBe(before + 1);
  await table.getByRole("link", { name: first }).click();
  await expect(name).toHaveValue(first);
});
