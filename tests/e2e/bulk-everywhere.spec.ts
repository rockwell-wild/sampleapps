import AxeBuilder from "./axe";
import { expect, test } from "@playwright/test";

test("bulk actions on the recycle bin", async ({ page }) => {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  const accounts = await (await page.request.get("/api/v1/accounts")).json();
  const ids: string[] = [];
  for (let i = 0; i < 3; i++) {
    const o = await (
      await page.request.post("/api/v1/orders", { data: { accountId: accounts.data[0].id } })
    ).json();
    ids.push(o.id);
    expect((await page.request.delete(`/api/v1/orders/${o.id}`)).ok()).toBe(true);
  }
  await page.goto("/quote-to-cash/bin");
  const bar = page.getByTestId("bulk-bar");
  const table = page.getByTestId("bin-table");
  await expect(table.getByRole("row")).toHaveCount(4); // header and three items

  await page.getByLabel("Select all shown rows").check();
  await bar.getByRole("button", { name: "Restore" }).click();
  await expect(page.getByText("3 restored.")).toBeVisible();
  await expect(page.getByTestId("bin-empty")).toBeVisible();
  for (const id of ids) expect((await page.request.get(`/api/v1/orders/${id}`)).ok()).toBe(true);

  // delete two again, then remove them for good from the bin
  for (const id of ids.slice(0, 2)) await page.request.delete(`/api/v1/orders/${id}`);
  await page.goto("/quote-to-cash/bin");
  await page.getByLabel("Select all shown rows").check();
  await bar.getByRole("button", { name: "Delete forever" }).click();
  await bar.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("2 deleted for good.")).toBeVisible();
  expect((await page.request.get(`/api/v1/orders/${ids[0]}`)).status()).toBe(404);
});

test("bulk actions on assets: review tasks and removal amendments", async ({ page }) => {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  expect((await page.request.post("/api/v1/samples", { data: { kind: "portfolio" } })).ok()).toBe(
    true,
  );
  await page.goto("/quote-to-cash/assets");
  const bar = page.getByTestId("bulk-bar");
  const table = page.getByTestId("assets-table");
  await table.getByRole("checkbox").nth(1).check();
  await table.getByRole("checkbox").nth(2).check();
  await bar.getByRole("button", { name: "Create review tasks" }).click();
  await bar.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByTestId("bulk-result")).toContainText("2 tasks created");
  const tasks = await (await page.request.get("/api/v1/tasks")).json();
  expect(
    tasks.data.filter((t: { title: string }) => /review: /i.test(t.title)).length,
  ).toBeGreaterThanOrEqual(2);

  await table.getByRole("checkbox").nth(1).check();
  await bar.getByRole("button", { name: "Remove via amendment" }).click();
  await bar.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByTestId("bulk-result")).toContainText(
    "1 amendment started with 1 removal",
    {
      timeout: 15_000,
    },
  );
  const amds = await (await page.request.get("/api/v1/amendments")).json();
  expect(amds.data.some((a: { ops: unknown[] }) => a.ops.length === 1)).toBe(true);
});

test("bulk actions on catalog tiles and order lines", async ({ page }) => {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  const accounts = await (await page.request.get("/api/v1/accounts")).json();
  const order = await (
    await page.request.post("/api/v1/orders", { data: { accountId: accounts.data[0].id } })
  ).json();

  // catalog: pick three products and add them to the draft order
  await page.goto("/quote-to-cash/catalog");
  for (const name of ["Pinecrest Analytics Seat", "Gateway Hub", "Tidewell Growth Plan"])
    await page.getByLabel(`Select ${name}`, { exact: true }).check();
  const catBar = page.getByTestId("catalog-bulk-bar");
  await expect(catBar).toContainText("3 selected");
  const axeCat = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(axeCat.violations.map((v) => v.id)).toEqual([]);
  await catBar.getByLabel("Order whose cart gets the selected products").selectOption(order.id);
  await catBar.getByRole("button", { name: "Add to cart" }).click();
  await expect(page.getByTestId("catalog-bulk-result")).toContainText(
    "3 products added to the cart",
  );
  await page
    .getByTestId("catalog-bulk-result")
    .getByRole("link", { name: "Go to pricing sheet" })
    .click();
  await page
    .getByTestId("sheet-cart")
    .getByRole("button", { name: "Add 3 items to the order" })
    .click();
  await expect(page.getByTestId("sheet-cart")).toHaveCount(0);

  // order lines: select two, discount them, then remove one
  await page.goto(`/quote-to-cash/orders/${order.id}`);
  await expect(page.getByLabel(/^Select (?!all)/)).toHaveCount(3);
  await page
    .getByLabel(/^Select (?!all)/)
    .nth(0)
    .check();
  await page
    .getByLabel(/^Select (?!all)/)
    .nth(1)
    .check();
  const bar = page.getByTestId("line-bulk-bar");
  await expect(bar).toBeVisible();
  const axeOrder = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(axeOrder.violations.map((v) => v.id)).toEqual([]);
  await bar.getByLabel("Discount percent for selected lines").fill("25");
  await bar.getByRole("button", { name: "Apply discount" }).click();
  await expect(page.getByTestId("line-bulk-result")).toContainText("25% discount set on 2 lines");
  await expect(page.getByTestId("approval-card")).toContainText("Approval required");

  await page
    .getByLabel(/^Select (?!all)/)
    .nth(2)
    .check();
  await bar.getByRole("button", { name: "Remove selected" }).click();
  await expect(page.getByTestId("line-bulk-result")).toContainText("1 line removed");
  const after = await (await page.request.get(`/api/v1/orders/${order.id}`)).json();
  expect(after.lines).toHaveLength(2);
});

test("bulk actions on overview widget rows and related records", async ({ page }) => {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  expect((await page.request.post("/api/v1/samples", { data: { kind: "portfolio" } })).ok()).toBe(
    true,
  );
  expect((await page.request.post("/api/v1/samples", { data: { kind: "deals" } })).ok()).toBe(true);

  // a bar widget: select two rows and export them
  await page.goto("/quote-to-cash");
  const stages = page.getByRole("region", { name: "Orders by stage", exact: true });
  await expect(stages.getByLabel(/^Select .* in Orders by stage$/).first()).toBeVisible();
  await stages
    .getByLabel(/^Select .* in Orders by stage$/)
    .nth(0)
    .check();
  await stages
    .getByLabel(/^Select .* in Orders by stage$/)
    .nth(1)
    .check();
  const axeDash = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    axeDash.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`),
  ).toEqual([]);
  const [dl] = await Promise.all([
    page.waitForEvent("download"),
    stages.getByRole("button", { name: "Export CSV" }).click(),
  ]);
  expect(dl.suggestedFilename()).toContain("Orders by stage");
  await expect(stages.getByTestId(/widget-bulk-.*-result/)).toContainText("2 rows exported");

  // a table widget: turn the selected rows into follow-up tasks
  const table = page.getByRole("region", { name: "Contracts by status", exact: true });
  await table
    .getByLabel(/^Select .* in Contracts by status$/)
    .first()
    .check();
  await table.getByRole("button", { name: "Create follow-up tasks" }).click();
  await expect(table.getByTestId(/widget-bulk-.*-result/)).toContainText("1 task created");
  const tasks = await (await page.request.get("/api/v1/tasks")).json();
  expect(tasks.data.some((t: { title: string }) => /Contracts by status/.test(t.title))).toBe(true);

  // related records on a contract with several links: select them all and create tasks
  const contracts = await (await page.request.get("/api/v1/contracts")).json();
  await page.goto(`/quote-to-cash/contracts/${contracts.data[0].id}`);
  const related = page.getByTestId("related-records");
  await expect(related.getByLabel(/^Select /).first()).toBeVisible();
  const n = await related.getByLabel(/^Select /).count();
  expect(n).toBeGreaterThan(1);
  await related
    .getByLabel(/^Select /)
    .nth(0)
    .check();
  await related
    .getByLabel(/^Select /)
    .nth(1)
    .check();
  await related.getByRole("button", { name: "Create tasks" }).click();
  await expect(related.getByTestId("related-bulk-result")).toContainText("2 tasks created");
});
