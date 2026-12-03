import { expect, test } from "@playwright/test";

test("bulk actions on tasks, amendments and assets", async ({ page }) => {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  expect((await page.request.post("/api/v1/samples", { data: { kind: "deals" } })).ok()).toBe(true);
  for (const title of ["Bulk one", "Bulk two"])
    expect((await page.request.post("/api/v1/tasks", { data: { title } })).ok()).toBe(true);

  // tasks: mark two of mine done, then delete them
  await page.goto("/quote-to-cash/tasks");
  const table = page.getByTestId("tasks-table");
  await table.getByLabel(/Select .*Bulk one/).check();
  await table.getByLabel(/Select .*Bulk two/).check();
  const bar = page.getByTestId("bulk-bar");
  await bar.getByRole("button", { name: "Mark done" }).click();
  await expect(page.getByTestId("bulk-result")).toContainText("2 marked done");
  await table.getByLabel(/Select .*Bulk one/).check();
  await table.getByLabel(/Select .*Bulk two/).check();
  await bar.getByRole("button", { name: "Delete" }).click();
  await bar.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByTestId("bulk-result")).toContainText("2 deleted");
  await expect(page.getByText("Bulk one")).toHaveCount(0);

  // amendments: the open draft gets its document
  await page.goto("/quote-to-cash/amendments");
  await page.getByLabel("Select all shown rows").check();
  await expect(page.getByTestId("bulk-bar")).toContainText("selected");
  await page.getByTestId("bulk-bar").getByRole("button", { name: "Create documents" }).click();
  await page.getByTestId("bulk-bar").getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByTestId("bulk-result")).toContainText("document", { timeout: 15_000 });

  // assets: select and export
  await page.goto("/quote-to-cash/assets");
  await page.getByLabel("Select all shown rows").check();
  const [dl] = await Promise.all([
    page.waitForEvent("download"),
    page.getByTestId("bulk-bar").getByRole("button", { name: "Export selected" }).click(),
  ]);
  expect(dl.suggestedFilename()).toContain("assets");
});
