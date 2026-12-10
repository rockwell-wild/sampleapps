import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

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

test("build a workflow by dragging blocks, simulate it, save it, and watch it run on a record", async ({
  page,
}) => {
  test.slow();
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  // An object to build on: the example.
  await page.goto("/quote-to-cash/admin/objects");
  await page.getByTestId("create-example").click();
  await expect(page).toHaveURL(/\/admin\/objects\/obj_/);

  await page.goto("/quote-to-cash/admin/workflows");
  await expect(page.getByTestId("no-workflows")).toBeVisible();
  await axe(page, "workflow list");
  await page.getByTestId("new-workflow").click();
  await expect(page).toHaveURL(/\/workflows\/new$/);
  await page.getByLabel("Workflow name").fill("Escalate finished installs");

  const canvas = page.getByTestId("canvas");
  // Trigger: drag "A record is created" onto the trigger node, then choose the object.
  await page
    .getByTestId("block-trigger-record_created")
    .dragTo(canvas.getByLabel("Trigger", { exact: true }).first());
  await canvas.getByLabel("Object").selectOption({ label: "Installation" });
  await expect(page.getByTestId("workflow-sentence")).toContainText("an installation is created");

  // Condition: drag the block into its lane and fill it in.
  await page
    .getByTestId("block-condition")
    .dragTo(canvas.getByRole("region", { name: "Conditions" }));
  const cond = page.getByTestId("condition-list").getByRole("listitem").first();
  await cond.getByLabel("Field").selectOption({ label: "Status" });
  await cond.getByLabel("Value").selectOption("Done");

  // Actions: the default task action is already there; drag in "Set a field" and reorder it first.
  await page
    .getByTestId("block-action-set_field")
    .dragTo(canvas.getByRole("region", { name: "Actions" }));
  const actions = page.getByTestId("action-list").getByRole("listitem");
  await expect(actions).toHaveCount(2);
  await actions.nth(1).getByTestId("drag-handle").dragTo(actions.nth(0));
  await expect(actions.nth(0)).toContainText("Set a field on the record");
  await actions.nth(0).getByLabel("Field to set").selectOption({ label: "Notes" });
  await actions.nth(0).getByLabel("Value to set").fill("Closed by workflow for {record}");
  await actions.nth(1).getByLabel("Task title").fill("Invoice {record}");

  // Simulate: nothing set, so the condition fails; set Status to Done and it would run.
  await expect(page.getByTestId("sim-verdict")).toHaveText(/Would not run/);
  await page.getByTestId("simulator").getByLabel("Status").selectOption("Done");
  await expect(page.getByTestId("sim-verdict")).toHaveText(/Would run/);
  await expect(page.getByTestId("sim-result")).toContainText('create the task "Invoice {record}"');
  await axe(page, "builder");

  await page.getByTestId("save-workflow").click();
  await expect(page).toHaveURL(/\/workflows\/flw_/);

  // It runs for real: a Done installation triggers it, a Planned one does not.
  await page.goto("/quote-to-cash/objects/installation");
  for (const [name, status] of [
    ["Site Alpha", "Done"],
    ["Site Beta", "Planned"],
  ]) {
    await page.getByTestId("new-record").click();
    await page.getByLabel(/Installation name/).fill(name!);
    await page.getByRole("dialog").getByLabel("Status").selectOption(status!);
    await page.getByTestId("save-record").click();
    await expect(page.getByRole("link", { name: name! })).toBeVisible();
  }
  await page.getByRole("link", { name: "Site Alpha" }).click();
  await expect(page.getByTestId("record-fields")).toContainText(
    "Closed by workflow for Site Alpha",
  );
  await page.goBack();
  await page.getByRole("link", { name: "Site Beta" }).click();
  await expect(page.getByTestId("record-fields")).not.toContainText("Closed by workflow");

  await page.goto("/quote-to-cash/tasks");
  await expect(page.getByRole("button", { name: "Invoice Site Alpha", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Invoice Site Beta", exact: true })).toHaveCount(0);

  // The run is in the log, and the workflow can be paused.
  await page.goto("/quote-to-cash/admin/workflows");
  await expect(page.getByTestId("run-log")).toContainText("Escalate finished installs");
  await page.getByRole("button", { name: "Active" }).first().click();
});

test("set a field and record triggers need an object, and the palette says so", async ({
  page,
}) => {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  await page.goto("/quote-to-cash/admin/workflows/new");
  await expect(page.getByTestId("block-trigger-record_created")).toBeDisabled();
  await expect(page.getByTestId("block-action-set_field")).toBeDisabled();
  await expect(
    page.getByText("Record triggers appear once you create a custom object."),
  ).toBeVisible();
  // Keyboard path: pressing a block adds it, no dragging needed.
  await page.getByTestId("block-condition").click();
  await expect(page.getByTestId("condition-list").getByRole("listitem")).toHaveCount(1);
  await page.getByTestId("block-action-webhook").click();
  await expect(page.getByTestId("action-list").getByRole("listitem")).toHaveCount(2);
});
