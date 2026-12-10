import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("pricing sheet: hundreds of lines, in-place edits, bulk discount, filters, paste import", async ({
  page,
}) => {
  // Two 100 line loads, a re-price and a bulk edit: slow when the whole suite runs at once.
  test.slow();
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  const accounts = await (await page.request.get("/api/v1/accounts")).json();
  const order = await (
    await page.request.post("/api/v1/orders", { data: { accountId: accounts.data[0].id } })
  ).json();
  await page.goto(`/quote-to-cash/orders/${order.id}/sheet`);
  await expect(page.getByRole("heading", { level: 1, name: "Pricing sheet" })).toBeVisible();

  // 200 lines via the sample button (twice)
  await page.getByRole("button", { name: "Add 100 sample lines" }).click();
  await expect(page.getByTestId("sheet-stats")).toContainText("100", { timeout: 15_000 });
  await page.getByRole("button", { name: "Add 100 sample lines" }).click();
  await expect(page.getByTestId("sheet-stats").getByText("200", { exact: true })).toBeVisible({
    timeout: 15_000,
  });

  // virtualised: far fewer rows in the DOM than lines
  const rendered = await page.getByRole("row").count();
  expect(rendered).toBeLessThan(60);
  const axe = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`),
  ).toEqual([]);

  // edit a quantity with the keyboard
  const grid = page.getByTestId("pricing-grid");
  const qty0 = Number((await page.locator("#ps-0-3").innerText()).replace(/,/g, "")); // shown as 1,215
  await grid.focus(); // the active cell starts on Qty of row 1
  await page.keyboard.press("Enter");
  const input = page.getByRole("textbox", { name: /^Qty, line 1/ });
  await input.fill(String(qty0 + 1));
  const netBefore = await page.locator("#ps-0-7").innerText();
  await input.press("Enter");
  await expect(page.locator("#ps-0-3")).toHaveText((qty0 + 1).toLocaleString("en-US"), {
    timeout: 15_000,
  });
  await expect(page.locator("#ps-0-7")).not.toHaveText(netBefore, { timeout: 15_000 });

  // discount on a selection
  await page.getByLabel("Select line 2", { exact: true }).check();
  await page.getByLabel("Select line 3", { exact: true }).check();
  await page.getByLabel("Discount %", { exact: true }).fill("12");
  await page.getByRole("button", { name: "Apply to selected" }).click();
  await expect(page.locator("#ps-1-6")).toHaveText("12%", { timeout: 15_000 });
  await expect(page.locator("#ps-2-6")).toHaveText("12%", { timeout: 15_000 });

  // approval flag and filter
  await page.getByLabel("Discount %", { exact: true }).fill("30");
  await page.getByRole("button", { name: "Apply to selected" }).click();
  await expect(page.getByTestId("sheet-stats")).toContainText("Needs approval", {
    timeout: 15_000,
  });
  await page.getByRole("button", { name: "Needs approval" }).click();
  await expect(page.getByText(/2 of 200 lines shown/)).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "All", exact: true }).click();

  // sort by net, descending
  await page.getByRole("button", { name: "Net" }).click();
  await page.getByRole("button", { name: /^Net/ }).click();
  // Scoped to the grid: a line's ramp panel, when open, has its own "Net" column header.
  await expect(
    page.getByTestId("pricing-grid").getByRole("columnheader", { name: /Net/ }),
  ).toHaveAttribute("aria-sort", "descending");

  // paste import, with a bad row rejected as a whole
  await page.getByRole("button", { name: "Paste rows" }).click();
  const dlg = page.getByRole("dialog", { name: "Paste rows" });
  await dlg.getByLabel("Rows to import").fill("PC-ANL, 10, 12\nNOPE, 1, 12");
  await dlg.getByRole("button", { name: "Import rows" }).click();
  await expect(dlg.getByRole("alert")).toContainText('unknown SKU "NOPE"');
  await dlg.getByLabel("Rows to import").fill("SKU, qty, term\nPC-ANL, 10, 12\nHW-GW, 2");
  await dlg.getByRole("button", { name: "Import rows" }).click();
  await expect(dlg).toBeHidden({ timeout: 15_000 });
  await expect(page.getByTestId("sheet-stats").getByText("202", { exact: true })).toBeVisible({
    timeout: 15_000,
  });

  // the order page points large orders at the sheet
  await page.goto(`/quote-to-cash/orders/${order.id}`);
  await expect(page.getByTestId("large-order-note")).toBeVisible();
});
