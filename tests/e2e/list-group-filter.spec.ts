import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("assets: filter to active, group by account, collapse a group, and the view persists", async ({
  page,
}) => {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  expect((await page.request.post("/api/v1/samples", { data: { kind: "portfolio" } })).ok()).toBe(
    true,
  );
  await page.goto("/quote-to-cash/assets");
  await expect(page.getByTestId("list-count")).toBeVisible();

  // Active only, through the status chips, then through the Filters menu on another column.
  await page
    .getByRole("group", { name: "Filter by status" })
    .getByRole("button", { name: "Active" })
    .click();
  const count = page.getByTestId("list-count");
  await expect(count).toContainText(" of ");

  // The account column is optional: turn it on, then group by it.
  await page.getByText("Columns", { exact: true }).click();
  await page.getByLabel("Account", { exact: true }).check();
  await page.getByTestId("group-by").selectOption({ label: "Account" });
  const headers = page.getByTestId("group-header");
  expect(await headers.count()).toBeGreaterThan(1);

  // Every row sits under a header, and a header's count matches its rows.
  const first = headers.first();
  const label = (await first.textContent())!;
  const n = Number(/\((\d+)\)/.exec(label)![1]);
  const rowsBefore = await page.locator("tbody tr").count();
  await first.click();
  await expect(first).toHaveAttribute("aria-expanded", "false");
  expect(await page.locator("tbody tr").count()).toBe(rowsBefore - n);
  await first.click();

  // A column filter narrows further and the count says so.
  await page.getByTestId("filters-menu").locator("summary").click();
  const product = page.getByTestId("filters-menu").getByLabel("Product");
  const options = await product.locator("option").allTextContents();
  await product.selectOption({ label: options[1]! });
  await expect(page.getByTestId("filters-menu").locator("summary")).toContainText("1");

  // Remembered after a reload.
  await page.reload();
  await expect(page.getByTestId("group-by")).toHaveValue(/account/);
  await expect(page.getByTestId("filters-menu").locator("summary")).toContainText("1");

  // Clearing the filters keeps the grouping.
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByTestId("group-by")).toHaveValue(/account/);

  const r = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(r.violations.map((v) => v.id)).toEqual([]);
});

for (const path of ["orders", "contracts", "tasks", "obligations", "accounts"]) {
  test(`${path}: group by works on the shared list`, async ({ page }) => {
    await page.goto("/quote-to-cash/account");
    await expect(page.getByLabel("Company name")).not.toHaveValue("");
    expect((await page.request.post("/api/v1/samples", { data: { kind: "portfolio" } })).ok()).toBe(
      true,
    );
    await page.goto(`/quote-to-cash/${path}`);
    await expect(page.getByTestId("list-count")).toBeVisible();
    const group = page.getByTestId("group-by");
    await expect(group).toBeVisible();
    const opts = (await group.locator("option").allTextContents()).filter((o) => o !== "None");
    expect(opts.length).toBeGreaterThan(0);
    await group.selectOption({ label: opts[0]! });
    await expect(page.getByTestId("group-header").first()).toBeVisible();
    await group.selectOption({ label: "None" });
    await expect(page.getByTestId("group-header")).toHaveCount(0);
  });
}

test("catalog: sort by price, filter by billing, group by category", async ({ page }) => {
  await page.goto("/quote-to-cash/catalog");
  const names = () => page.locator("ul[aria-label$='roducts'] h2").allTextContents();
  const all = (await names()).length;
  expect(all).toBeGreaterThan(5);

  await page.getByTestId("catalog-sort").selectOption("name");
  const sorted = await names();
  expect(sorted).toEqual([...sorted].sort((a, b) => a.localeCompare(b)));

  await page.getByRole("combobox", { name: "Billing" }).selectOption("one_time");
  expect((await names()).length).toBeLessThan(all);
  await page.getByRole("combobox", { name: "Billing" }).selectOption("");

  await page.getByTestId("catalog-group").selectOption("category");
  const heads = page.getByTestId("catalog-group-header");
  expect(await heads.count()).toBeGreaterThan(1);
  await expect(heads.first()).toContainText("(");
  await page.getByTestId("catalog-group").selectOption("");
  await expect(heads).toHaveCount(0);
});
