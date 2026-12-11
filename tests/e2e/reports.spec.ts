import AxeBuilder from "./axe";
import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

async function axe(page: Page) {
  const r = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`),
  ).toEqual([]);
}
const load = async (page: Page) => {
  await page.goto("/quote-to-cash");
  expect((await page.request.post("/api/v1/samples", { data: { kind: "deals" } })).ok()).toBe(true);
};

test("overview on a phone: charts below the fold draw only when scrolled near", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await load(page);
  await page.goto("/quote-to-cash");
  const frames = page.locator('[data-testid="dashboard-widget"] div[role="img"]');
  await expect(frames.first()).toBeAttached();
  // Every chart starts below the fold, its space held. Once the page has settled (when the charting
  // library would have loaded and drawn them), none is drawn.
  expect((await frames.first().boundingBox())!.y).toBeGreaterThan(844);
  await page.waitForLoadState("networkidle");
  await expect(frames.locator("svg")).toHaveCount(0);
  const last = frames.last();
  await last.scrollIntoViewIfNeeded();
  await expect(last.locator("svg").first()).toBeVisible();
});

test("overview: standard dashboards, filters, refresh, customize a copy, Excel export", async ({
  page,
}) => {
  test.slow();
  await page.goto("/quote-to-cash");
  await expect(page.getByTestId("dashboard-empty")).toBeVisible();
  await load(page);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
  await expect(page.getByTestId("dashboard-empty")).toBeHidden();

  // headline figures are short, months read as words
  const closed = page.getByRole("region", { name: "Closed won", exact: true });
  await expect(closed.getByTestId("kpi-value")).toHaveText(/^\$[\d.]+[KM]$/);
  const byMonth = page.getByRole("region", { name: "Closed won by month", exact: true });
  await expect(byMonth).not.toContainText(/\d{4}-\d{2}/);
  await expect(byMonth).toContainText(/[A-Z][a-z]{2} \d{4}/);
  await axe(page);

  // a dashboard filter narrows every component that has the field
  const stages = page.getByRole("region", { name: "Orders by stage", exact: true });
  const before = await stages.textContent();
  const industry = page.getByLabel("Industry", { exact: true });
  const options = await industry.locator("option").allTextContents();
  expect(options.length).toBeGreaterThan(2);
  await industry.selectOption({ index: 1 });
  await expect.poll(async () => stages.textContent()).not.toBe(before);
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect.poll(async () => stages.textContent()).toBe(before);

  // refresh stamps the time
  await page.getByRole("button", { name: "Refresh the dashboard" }).click();
  await expect(page.getByTestId("as-of")).toContainText(/As of \d/);

  // the second standard dashboard
  await page
    .getByLabel("Dashboard", { exact: true })
    .selectOption({ label: "Contracts and renewals" });
  await expect(page.getByRole("region", { name: "Renewals by month" })).toBeVisible();

  // customizing a standard dashboard makes your own copy
  await page.getByLabel("Dashboard", { exact: true }).selectOption({ label: "Sales overview" });
  await expect(page).toHaveURL(/d=std_sales/);
  await expect(page.getByRole("region", { name: "Open pipeline" })).toBeVisible();
  await page.getByRole("button", { name: "Customize" }).click();
  await expect(page).toHaveURL(/d=dsh_[a-z0-9]{8}&edit=1/);
  await expect(page.getByTestId("dashboard-editor")).toBeVisible();
  const count = await page.getByTestId("dashboard-widget").count();
  await page.getByRole("button", { name: "Add component" }).click();
  const dlg = page.getByRole("dialog", { name: "Add component" });
  await dlg.getByLabel("Title").fill("Top industries");
  await dlg.getByLabel("Report").selectOption({ label: "Pipeline by industry (Orders)" });
  await dlg.getByLabel("Show as").selectOption("bar");
  await dlg.getByRole("button", { name: "Add component" }).click();
  await expect(page.getByTestId("dashboard-widget")).toHaveCount(count + 1);
  await page.reload();
  await expect(page.getByRole("region", { name: "Top industries" })).toBeVisible();
  await page.getByRole("button", { name: "Remove Top industries" }).click();
  await expect(page.getByTestId("dashboard-widget")).toHaveCount(count);

  // the original is untouched
  const list = await (await page.request.get("/api/v1/dashboards")).json();
  expect(list.data.filter((d: { standard: boolean }) => !d.standard)).toHaveLength(1);

  // Excel export is a real workbook with a sheet per component
  const [dl] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export to Excel" }).click(),
  ]);
  expect(dl.suggestedFilename()).toBe("quote-to-cash-dashboard.xlsx");
  const bytes = readFileSync((await dl.path())!);
  expect(bytes.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 3, 4]));
  expect(bytes.toString("latin1")).toContain("Orders by stage");
});

test("build a report: summary with a filter and a second measure, chart, save, drill, pin to a dashboard", async ({
  page,
}) => {
  test.slow();
  await load(page);
  await page.goto("/quote-to-cash/reports");
  await expect(page.getByTestId("reports-table")).toContainText("Orders by stage");
  await page.getByTestId("new-report").click();
  await page
    .getByRole("dialog", { name: "New report" })
    .getByLabel("Report type")
    .selectOption("orders");
  await page.getByRole("button", { name: "Start report" }).click();
  await expect(page).toHaveURL(/reports\/new\?source=orders/);
  await expect(page.getByTestId("report-count")).toContainText("records");

  await page.getByLabel("Summary", { exact: true }).check({ force: true });
  await page.getByLabel("Group rows by").selectOption({ label: "Account" });
  await page.getByRole("button", { name: "Add filter" }).click();
  await page.getByLabel("Filter 1 field").selectOption({ label: "Stage" });
  await page.getByLabel("Filter 1 value").selectOption("Closed won");
  await page.getByRole("button", { name: "Add measure" }).click();
  await page.getByLabel("Measure 2 function").selectOption("sum");
  await page.getByLabel("Measure 2 field").selectOption({ label: "Net value (USD)" });
  await page.getByLabel("Chart type").selectOption("column");
  const preview = page.getByTestId("report-preview");
  await expect(preview.getByRole("columnheader", { name: "Sum of Net value (USD)" })).toBeVisible();
  await expect(page.getByTestId("report-chart")).toBeVisible();
  // The count line ends with "as of <time>", which moves on at a minute boundary; compare the count only.
  const won = (await preview.getByTestId("report-count").textContent())!.split(", as of")[0];
  await axe(page);

  // an invalid report says why and does not run
  await page.getByLabel("Measure 2 function").selectOption("avg");
  await page.getByLabel("Measure 2 field").selectOption({ label: "Discount" });
  await expect(page.getByTestId("report-problem")).toBeHidden();
  await page.getByLabel("Measure 2 function").selectOption("sum");
  await expect(page.getByTestId("report-problem")).toContainText("cannot be added up");
  await expect(page.getByTestId("save-report")).toBeDisabled();
  await page.getByLabel("Measure 2 function").selectOption("avg");
  await expect(page.getByTestId("report-problem")).toBeHidden();

  // save, then it is in the list and survives a reload
  await page.getByTestId("save-report").click();
  const saveDlg = page.getByRole("dialog", { name: "Save report as" });
  await saveDlg.getByLabel("Report name").fill("Won by account");
  await saveDlg.getByRole("button", { name: "Save report" }).click();
  await expect(page).toHaveURL(/reports\/rpt_[a-z0-9]{8}$/);
  await page.reload();
  await expect(page.getByLabel("Report name")).toHaveValue("Won by account");
  await expect(page.getByTestId("report-count")).toHaveText(new RegExp(`^${won}, as of `));

  // drill into a group
  await preview
    .getByRole("button", { name: /^(?!Select)/ })
    .first()
    .click();
  await expect(page.getByTestId("drill-chip")).toBeVisible();
  await page.getByRole("button", { name: "Show all groups" }).click();
  await expect(page.getByTestId("drill-chip")).toBeHidden();

  // CSV export
  const [csv] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "CSV" }).click(),
  ]);
  expect(csv.suggestedFilename()).toBe("Won by account.csv");
  expect(readFileSync((await csv.path())!, "utf8")).toContain("Total");

  // pin it
  await page.getByRole("button", { name: "Add to dashboard" }).click();
  const pin = page.getByRole("dialog", { name: "Add to dashboard" });
  await pin.getByLabel("Show as").selectOption("column");
  await pin.getByRole("button", { name: "Add component" }).click();
  await pin.getByRole("link", { name: "Open the dashboard" }).click();
  await expect(page.getByRole("region", { name: "Won by account" })).toBeVisible();

  // a saved report can be deleted
  const rep = (await (await page.request.get("/api/v1/reports")).json()).data.find(
    (r: { standard: boolean }) => !r.standard,
  );
  await page.goto(`/quote-to-cash/reports/${rep.id}`);
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page).toHaveURL(/\/reports$/);
  // and the dashboard that used it says so instead of breaking
  await page.goto("/quote-to-cash");
  await page.getByLabel("Dashboard", { exact: true }).selectOption({ label: "My dashboard" });
  await expect(page.getByRole("alert").filter({ hasText: "was deleted" })).toBeVisible();
});

test("a standard report can be explored but only saved as a copy", async ({ page }) => {
  await load(page);
  await page.goto("/quote-to-cash/reports/std_stages");
  await expect(page.getByTestId("report-count")).toContainText("records");
  await expect(page.getByTestId("save-report")).toHaveCount(0);
  await page.getByLabel("Report name").fill("Stages, my way");
  await page.getByRole("button", { name: "Save as" }).click();
  await page
    .getByRole("dialog", { name: "Save report as" })
    .getByRole("button", { name: "Save report" })
    .click();
  await expect(page).toHaveURL(/reports\/rpt_/);
  const std = await page.request.patch("/api/v1/reports/std_stages", { data: { name: "x" } });
  expect(std.status()).toBe(409);
});

test("custom objects are report types too", async ({ page }) => {
  await page.goto("/quote-to-cash");
  const def = await (
    await page.request.post("/api/v1/objects", {
      data: {
        api: "site",
        label: "Site",
        plural: "Sites",
        description: "",
        fields: [
          {
            id: "kind",
            label: "Kind",
            type: "picklist",
            required: false,
            options: ["Depot", "Office"],
          },
          { id: "cost", label: "Cost", type: "currency", required: false },
        ],
      },
    })
  ).json();
  for (const [k, c] of [
    ["Depot", 10],
    ["Depot", 5],
    ["Office", 7],
  ] as const)
    await page.request.post(`/api/v1/objects/${def.id}/records`, {
      data: { name: `S${c}`, values: { kind: k, cost: c } },
    });
  await page.goto("/quote-to-cash/reports");
  await page.getByTestId("new-report").click();
  await page
    .getByRole("dialog", { name: "New report" })
    .getByLabel("Report type")
    .selectOption({ label: "Sites (3)" });
  await page.getByRole("button", { name: "Start report" }).click();
  await expect(page.getByTestId("report-count")).toContainText("3 records");
  await page.getByLabel("Summary", { exact: true }).check({ force: true });
  await page.getByLabel("Group rows by").selectOption({ label: "Kind" });
  await page.getByRole("button", { name: "Add measure" }).click();
  await page.getByLabel("Measure 2 function").selectOption("sum");
  await page.getByLabel("Measure 2 field").selectOption({ label: "Cost" });
  const preview = page.getByTestId("report-preview");
  await expect(preview.getByRole("row", { name: /Depot.*\$15\.00/ })).toBeVisible();
  await expect(preview.getByRole("row", { name: /Office.*\$7\.00/ })).toBeVisible();
});
