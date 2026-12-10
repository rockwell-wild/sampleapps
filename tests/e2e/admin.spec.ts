import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const nav = (page: Page) => page.getByRole("navigation", { name: "Quote-to-Cash" });
const navLabels = (page: Page) => nav(page).getByRole("link").allTextContents();

async function axe(page: Page, label: string) {
  const r = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    r.violations.map(
      (v) => `${label} ${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`,
    ),
  ).toEqual([]);
}

test("Object Manager: create an object with fields, add records, list it, and it joins the sidebar", async ({
  page,
}) => {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");

  await page.getByRole("link", { name: "Admin" }).click();
  await page.getByRole("link", { name: "Object Manager" }).first().click();
  await expect(page.getByTestId("no-objects")).toBeVisible();
  await axe(page, "object manager");

  await page.getByTestId("new-object").click();
  await page.getByLabel("Label (singular)").fill("Site Visit");
  await expect(page.getByLabel("Plural label")).toHaveValue("Site Visits");
  await expect(page.getByText("site_visit")).toBeVisible();
  await page.getByRole("button", { name: "Create object" }).click();
  await expect(page).toHaveURL(/\/admin\/objects\/obj_/);
  await expect(page.getByTestId("no-fields")).toBeVisible();

  // A picklist needs values; then a number and a lookup.
  await page.getByTestId("add-field").click();
  await page.getByLabel("Label", { exact: true }).fill("Outcome");
  await page.getByLabel("Type").selectOption("picklist");
  await page.getByRole("dialog").getByRole("button", { name: "Add field" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "at least one picklist value" }),
  ).toBeVisible();
  await page.getByLabel("Values, one per line").fill("Won\nLost\nPending");
  await page.getByRole("dialog").getByRole("button", { name: "Add field" }).click();
  await page.getByTestId("add-field").click();
  await page.getByLabel("Label", { exact: true }).fill("Duration hours");
  await page.getByLabel("Type").selectOption("number");
  await page.getByRole("dialog").getByRole("button", { name: "Add field" }).click();
  await page.getByTestId("add-field").click();
  await page.getByLabel("Label", { exact: true }).fill("Customer");
  await page.getByLabel("Type").selectOption("lookup");
  await page.getByRole("dialog").getByRole("button", { name: "Add field" }).click();
  const list = page.getByTestId("field-list");
  await expect(list.getByRole("listitem")).toHaveCount(3);
  await axe(page, "object detail");

  // Reorder fields by dragging the last to the top; the order is saved.
  await list
    .getByRole("listitem")
    .nth(2)
    .getByTestId("drag-handle")
    .dragTo(list.getByRole("listitem").nth(0));
  await expect(list.getByRole("listitem").nth(0)).toContainText("Customer");
  await page.reload();
  await expect(page.getByTestId("field-list").getByRole("listitem").nth(0)).toContainText(
    "Customer",
  );

  // The sidebar has the new tab without a reload of the app.
  await expect(nav(page).getByRole("link", { name: "Site Visits" })).toBeVisible();

  // Records: validation, creation, and the shared list with grouping.
  await page.getByRole("link", { name: "View records" }).click();
  await expect(page.getByTestId("no-records")).toBeVisible();
  for (const [name, outcome] of [
    ["Visit one", "Won"],
    ["Visit two", "Won"],
    ["Visit three", "Lost"],
  ]) {
    await page.getByTestId("new-record").click();
    await page.getByLabel(/Site Visit name/).fill(name!);
    await page.getByRole("dialog").getByLabel("Outcome").selectOption(outcome!);
    await page.getByRole("dialog").getByLabel("Duration hours").fill("2.5");
    await page.getByTestId("save-record").click();
    await expect(page.getByRole("link", { name: name! })).toBeVisible();
  }
  await expect(page.getByTestId("list-count")).toContainText("3 records");
  await page.getByTestId("group-by").selectOption({ label: "Outcome" });
  await expect(page.getByTestId("group-header")).toHaveCount(2);
  await axe(page, "object list");

  // Detail, edit, delete.
  await page.getByRole("link", { name: "Visit three" }).click();
  await expect(page.getByTestId("record-title")).toHaveText("Visit three");
  await expect(page.getByTestId("record-fields")).toContainText("Lost");
  await page.getByTestId("edit-record").click();
  await page.getByRole("dialog").getByLabel("Outcome").selectOption("Pending");
  await page.getByTestId("save-record").click();
  await expect(page.getByTestId("record-fields")).toContainText("Pending");
  await page.getByRole("button", { name: "Delete" }).click();
  await page.getByTestId("confirm-delete-record").click();
  await expect(page).toHaveURL(/\/objects\/site_visit$/);
});

test("Create an example, then delete the object and its sidebar tab goes", async ({ page }) => {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  await page.goto("/quote-to-cash/admin/objects");
  await page.getByTestId("create-example").click();
  await expect(page).toHaveURL(/\/admin\/objects\/obj_/);
  await expect(page.getByTestId("field-list").getByRole("listitem")).toHaveCount(6);
  await expect(nav(page).getByRole("link", { name: "Installations" })).toBeVisible();
  await page.getByRole("button", { name: "Delete object" }).click();
  await page.getByTestId("confirm-delete-object").click();
  await expect(page).toHaveURL(/\/admin\/objects$/);
  await expect(nav(page).getByRole("link", { name: "Installations" })).toHaveCount(0);
});

test("a dialog reopened before its last close event fires stays open", async ({ page }) => {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  await page.goto("/quote-to-cash/admin/objects");
  await page.getByTestId("create-example").click();
  await expect(page.getByTestId("field-list").getByRole("listitem")).toHaveCount(6);
  await page.getByTestId("add-field").click();
  const dialog = page.getByRole("dialog", { name: "Add a field" });
  await expect(dialog).toBeVisible();
  // Cancel, then Add field again before the browser has fired the first close event, as a quick
  // second click does: the new dialog must not be shut by the old close.
  await page.evaluate(async () => {
    const buttons = [...document.querySelectorAll("dialog[open] button")];
    (buttons.find((b) => b.textContent?.trim() === "Cancel") as HTMLButtonElement).click();
    for (let i = 0; i < 5; i++) await Promise.resolve();
    (document.querySelector('[data-testid="add-field"]') as HTMLButtonElement).click();
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
  await page.evaluate(() => new Promise((r) => setTimeout(r, 100)));
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Label", { exact: true })).toBeVisible();
});

test("Navigation editor: drag to reorder, hide, rename, save, and reset", async ({ page }) => {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  await page.goto("/quote-to-cash/admin/navigation");
  const rows = page.getByTestId("nav-editor").getByRole("listitem");
  await expect(rows.first()).toBeVisible();
  await axe(page, "navigation editor");

  // Drag Catalog above Accounts, with the keyboard buttons for another move.
  await rows.nth(4).getByTestId("drag-handle").dragTo(rows.nth(2));
  await expect(rows.nth(2).getByRole("textbox")).toHaveValue("Catalog");
  await page.getByRole("button", { name: "Move Tasks up" }).click();
  await page.getByRole("button", { name: "Move Tasks up" }).click();

  await page.getByLabel("Label for Orders").fill("Deals");
  await rows
    .filter({ has: page.getByLabel("Label for Recycle bin") })
    .getByRole("button", { name: "Shown" })
    .click();
  await page.getByTestId("nav-save").click();

  await expect.poll(() => navLabels(page)).toContain("Deals");
  const labels = await navLabels(page);
  expect(labels.slice(0, 4)).toEqual(["Overview", "Reports", "Catalog", "Accounts"]);
  expect(labels).toContain("Deals");
  expect(labels).not.toContain("Orders");
  expect(labels).not.toContain("Recycle bin");
  expect(labels.at(-1)).toBe("Admin"); // pinned, not editable

  // Persisted across a reload; Settings cannot be hidden.
  await page.reload();
  await expect.poll(() => navLabels(page)).toContain("Deals");
  await expect(
    page
      .getByTestId("nav-editor")
      .getByRole("listitem")
      .filter({ has: page.getByLabel("Label for Settings") })
      .getByRole("button", { name: "Shown" }),
  ).toBeDisabled();

  await page.getByRole("button", { name: "Reset to default" }).click();
  await expect
    .poll(async () => (await navLabels(page)).slice(0, 5))
    .toEqual(["Overview", "Reports", "Accounts", "Orders", "Catalog"]);
});
