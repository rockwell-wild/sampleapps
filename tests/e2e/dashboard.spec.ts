import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

test("overview: reports from closed-won deals, point-and-click edits, Excel export", async ({
  page,
}) => {
  await page.goto("/quote-to-cash");
  await expect(page.getByTestId("dashboard-empty")).toBeVisible();
  const loaded = await page.request.post("/api/v1/samples", { data: { kind: "deals" } });
  expect(loaded.ok()).toBe(true);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
  await expect(page.getByTestId("dashboard-empty")).toBeHidden();
  const closed = page.getByRole("region", { name: "Closed won", exact: true });
  await expect(closed.getByTestId("kpi-value")).not.toHaveText("$0.00");

  // headline figures are short, and months read as words
  await expect(closed.getByTestId("kpi-value")).toHaveText(/^\$[\d.]+[KM]$/);
  const byMonth = page.getByRole("region", { name: "Closed won by month", exact: true });
  await expect(byMonth).not.toContainText(/\d{4}-\d{2}/);
  await expect(byMonth).toContainText(/[A-Z][a-z]{2} \d{4}/);

  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(
    axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`),
  ).toEqual([]);

  // add a widget, then remove it, in edit mode
  const before = await page.getByTestId("dashboard-widget").count();
  await page.getByRole("button", { name: "Customize" }).click();
  await page.getByRole("button", { name: "Add widget" }).click();
  const dlg = page.getByRole("dialog", { name: "Add widget" });
  await dlg.getByLabel("Title").fill("Top accounts");
  await dlg.getByLabel("Data").selectOption("orders");
  await dlg.getByLabel("Measure").selectOption("net");
  await dlg.getByLabel("Group by").selectOption("account");
  await dlg.getByRole("button", { name: "Add widget" }).click();
  await expect(page.getByTestId("dashboard-widget")).toHaveCount(before + 1);
  await page.reload();
  await expect(page.getByRole("region", { name: "Top accounts" })).toBeVisible();
  await page.getByRole("button", { name: "Customize" }).click();
  await page.getByRole("button", { name: "Remove Top accounts" }).click();
  await expect(page.getByTestId("dashboard-widget")).toHaveCount(before);

  // Excel export is a real workbook
  const [dl] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export to Excel" }).click(),
  ]);
  expect(dl.suggestedFilename()).toBe("quote-to-cash-dashboard.xlsx");
  const bytes = readFileSync((await dl.path())!);
  expect(bytes.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 3, 4]));
  expect(bytes.toString("latin1")).toContain("Orders detail");
});
