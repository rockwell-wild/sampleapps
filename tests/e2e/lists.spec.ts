import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

async function axe(page: import("@playwright/test").Page) {
  const r = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`),
  ).toEqual([]);
}

/** Two extra orders so sorting and filtering have something to do (the session also holds a seeded order). */
async function seed(page: import("@playwright/test").Page) {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  const acc = (await (await page.request.get("/api/v1/accounts")).json()).data[0];
  for (const qty of [10, 400]) {
    const o = await (
      await page.request.post("/api/v1/orders", { data: { accountId: acc.id } })
    ).json();
    await page.request.post(`/api/v1/orders/${o.id}/lines`, {
      data: { productId: "pinecrest-analytics", qty, termMonths: 12 },
    });
  }
}

test.describe("list views", () => {
  test("search, filter, sort, columns, density and CSV export work, and the view is remembered", async ({
    page,
  }) => {
    await seed(page);
    await page.goto("/quote-to-cash/orders");
    const table = page.getByTestId("orders-table");
    await expect(table.getByRole("row")).toHaveCount(4); // header + seeded + 2
    await expect(page.getByTestId("list-count")).toContainText("3 records");

    // account names are shown, not ids
    await expect(table.getByRole("columnheader", { name: /Account/ })).toBeVisible();

    // sort by net total: ascending then descending
    const totalHeader = table.getByRole("columnheader", { name: /Net total/ });
    await totalHeader.getByRole("button").click();
    await expect(totalHeader).toHaveAttribute("aria-sort", "ascending");
    const first = async () => (await table.getByRole("row").nth(1).innerText()).split("\n")[0];
    const asc = await first();
    await totalHeader.getByRole("button").click();
    await expect(totalHeader).toHaveAttribute("aria-sort", "descending");
    expect(await first()).not.toBe(asc);

    // filter by status
    await page
      .getByRole("group", { name: "Filter by status" })
      .getByRole("button", { name: "Active" })
      .click();
    await expect(table.getByRole("row")).toHaveCount(2);
    await expect(page.getByTestId("list-count")).toContainText("1 of 3");
    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect(table.getByRole("row")).toHaveCount(4);

    // search with no match, then clear
    await page.getByRole("searchbox").fill("zzzz-no-such");
    await expect(page.getByText("Nothing matches")).toBeVisible();
    await expect(table.getByRole("row")).toHaveCount(1); // header only
    await page.getByRole("button", { name: "Clear filters" }).click();

    // optional column and density
    await page.locator("summary", { hasText: "Columns" }).click();
    await page.getByRole("checkbox", { name: "Created" }).check();
    await expect(table.getByRole("columnheader", { name: "Created" })).toBeVisible();
    await page.getByRole("button", { name: /Comfortable/ }).click();
    await expect(page.getByRole("button", { name: /Compact/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await axe(page);

    // the view survives a reload
    await page.reload();
    await expect(
      page.getByTestId("orders-table").getByRole("columnheader", { name: "Created" }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: /Compact/ })).toBeVisible();
    await expect(
      page.getByTestId("orders-table").getByRole("columnheader", { name: /Net total/ }),
    ).toHaveAttribute("aria-sort", "descending");

    // CSV export contains the visible columns and rows
    const [dl] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Export CSV" }).click(),
    ]);
    expect(dl.suggestedFilename()).toBe("orders.csv");
    const csv = (
      await (await import("node:fs/promises")).readFile((await dl.path())!, "utf8")
    ).split("\r\n");
    expect(csv[0]).toBe("Order,Account,Status,Lines,Net total,Created,Owner");
    expect(csv).toHaveLength(4);
  });

  test("contracts, assets and amendments lists share the same controls", async ({ page }) => {
    for (const [path, name] of [
      ["/quote-to-cash/contracts", /Contracts in this demo/],
      ["/quote-to-cash/assets", /Assets in this demo/],
      ["/quote-to-cash/amendments", /Amendments in this demo/],
    ] as const) {
      await page.goto(path);
      const empty = page.getByText(/^No (contracts|assets|amendments) yet/);
      const table = page.getByRole("table", { name });
      await expect(table.or(empty)).toBeVisible();
      if (await empty.isVisible()) continue; // nothing created yet in this session
      await expect(page.getByRole("button", { name: "Export CSV" })).toBeVisible();
    }
  });
});
