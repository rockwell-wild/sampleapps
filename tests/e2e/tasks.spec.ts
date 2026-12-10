import AxeBuilder from "./axe";
import { expect, test, type Page } from "@playwright/test";
import { ownVisitor } from "./visitor";

ownVisitor(test);

async function axe(page: Page) {
  const r = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`),
  ).toEqual([]);
}

async function start(page: Page) {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
}

test.describe("tasks", () => {
  test("the page lists what needs attention, derived from the records, and links to them", async ({
    page,
  }) => {
    await start(page);
    const acc = (await (await page.request.get("/api/v1/accounts")).json()).data.at(-1);
    const o = await (
      await page.request.post("/api/v1/orders", { data: { accountId: acc.id } })
    ).json();
    await page.goto("/quote-to-cash/tasks");
    const table = page.getByTestId("tasks-table");
    await expect(
      table.getByRole("row", { name: new RegExp(`Add products to ${o.number}`) }),
    ).toBeVisible();
    await expect(table.getByRole("row", { name: /Needs attention/ }).first()).toBeVisible();
    await axe(page);

    // adding a line clears the derived task and raises the next one
    await page.request.post(`/api/v1/orders/${o.id}/lines`, {
      data: { productId: "pinecrest-analytics", qty: 20, termMonths: 12 },
    });
    await page.reload();
    await expect(table.getByText(`Add products to ${o.number}`)).toHaveCount(0);
    await expect(table.getByText(`Generate the contract for ${o.number}`)).toBeVisible();
    await table.getByRole("link", { name: o.number }).first().click();
    await expect(page.getByRole("heading", { level: 1, name: o.number })).toBeVisible();
  });

  test("create, complete, edit and delete (with undo) a task of your own", async ({ page }) => {
    await start(page);
    await page.goto("/quote-to-cash/tasks");
    await page.getByRole("button", { name: "New task" }).click();
    const dialog = page.getByRole("dialog", { name: "New task" });
    await dialog.getByRole("button", { name: "Add task" }).click();
    await expect(dialog.getByRole("alert")).toBeVisible(); // a title is required
    await dialog.getByLabel("Title").fill("Call the customer");
    await dialog.getByLabel("Due date (optional)").fill("2020-01-02");
    await axe(page);
    await dialog.getByRole("button", { name: "Add task" }).click();

    const table = page.getByTestId("tasks-table");
    const row = table.getByRole("row", { name: /Call the customer/ });
    await expect(row).toContainText("2020-01-02 (overdue)");
    await expect(page.getByTestId("task-summary")).toContainText("overdue");

    await row.getByRole("checkbox", { name: "Mark done: Call the customer" }).click();
    await expect(row).toContainText("Done");
    await page
      .getByRole("group", { name: "Filter by status" })
      .getByRole("button", { name: "Open" })
      .click();
    await expect(table.getByRole("row", { name: /Call the customer/ })).toHaveCount(0);
    await page.getByRole("button", { name: "Clear filters" }).click();
    await row.getByRole("checkbox", { name: "Reopen: Call the customer" }).click();
    await expect(
      row.getByRole("checkbox", { name: "Mark done: Call the customer" }),
    ).not.toBeChecked();

    await row.getByRole("button", { name: "Edit Call the customer" }).click();
    await page.getByRole("dialog", { name: "Edit task" }).getByLabel("Title").fill("Call Pat");
    await page
      .getByRole("dialog", { name: "Edit task" })
      .getByRole("button", { name: "Save task" })
      .click();
    await expect(table.getByRole("row", { name: /Call Pat/ })).toBeVisible();

    await table.getByRole("button", { name: "Delete Call Pat" }).click();
    await expect(table.getByRole("row", { name: /Call Pat/ })).toHaveCount(0);
    await page.getByTestId("toast").getByRole("button", { name: "Undo" }).click();
    await expect(table.getByRole("row", { name: /Call Pat/ })).toBeVisible();
  });

  test("the nav links to tasks and the assistant can add one", async ({ page }) => {
    await start(page);
    await page
      .getByRole("navigation", { name: "Quote-to-Cash" })
      .getByRole("link", { name: "Tasks" })
      .click();
    await expect(page.getByRole("heading", { level: 1, name: "Tasks" })).toBeVisible();
    await page.getByTestId("chat-toggle").click();
    await page.getByLabel("Message the assistant").fill("Add a task: Prepare the renewal");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByTestId("chat-log")).toContainText("Done", { timeout: 15_000 });
    await page.reload();
    await expect(
      page.getByTestId("tasks-table").getByRole("row", { name: /Prepare the renewal/ }),
    ).toBeVisible();
  });

  test("click into a task: reassign, preview and record a reminder, edit the customer contact", async ({
    page,
  }) => {
    await start(page);
    const acc = (await (await page.request.get("/api/v1/accounts")).json()).data.at(-1);
    const o = await (
      await page.request.post("/api/v1/orders", { data: { accountId: acc.id } })
    ).json();
    await page.request.post("/api/v1/tasks", {
      data: { title: "Chase the signed PO", link: { kind: "order", id: o.id } },
    });
    await page.goto("/quote-to-cash/tasks");
    await page.getByRole("button", { name: "Chase the signed PO", exact: true }).click();
    const d = page.getByRole("dialog", { name: "Chase the signed PO" });
    await expect(d.getByTestId("task-detail")).toBeVisible();

    // reminding needs an assignee
    await expect(d.getByRole("button", { name: "Remind" })).toBeDisabled();
    await d.getByLabel("Assigned to").selectOption("Priya Raman");
    await expect(d.getByRole("button", { name: "Remind Priya" })).toBeEnabled();
    await expect(d.getByTestId("task-history")).toContainText("Assigned to Priya Raman");

    await d.getByRole("button", { name: "Remind Priya" }).click();
    const preview = d.getByTestId("reminder-preview");
    await expect(preview).toContainText("Email preview, not sent");
    await expect(preview).toContainText("priya.raman@fernvale.example");
    await expect(preview).toContainText("Reminder: Chase the signed PO");
    await d.getByLabel("Add a line (optional)").fill("Customer called twice.");
    await d.getByRole("button", { name: "Record reminder" }).click();
    await expect(d.getByRole("status").filter({ hasText: "does not send email" })).toBeVisible();
    await expect(d.getByTestId("task-history")).toContainText("Reminder to Priya Raman");
    await expect(d.getByTestId("task-history")).toContainText("Customer called twice.");
    await axe(page);

    // edit the linked customer's contact; it is saved to the account
    await d.getByLabel("Contact name").fill("Dana Whitfield");
    await d.getByLabel("Contact email").fill("dana@harborlinefoods.example");
    await d.getByRole("button", { name: "Save contact" }).click();
    await expect(d.getByText("Contact saved.")).toBeVisible();
    const saved = await (await page.request.get(`/api/v1/accounts/${acc.id}`)).json();
    expect(saved.billingContact).toMatchObject({
      name: "Dana Whitfield",
      email: "dana@harborlinefoods.example",
    });
    await d.getByLabel("Contact email").fill("not an email");
    await d.getByRole("button", { name: "Save contact" }).click();
    await expect(d.getByRole("alert")).toBeVisible();

    // reassign, then the list shows the new owner
    await d.getByLabel("Assigned to").selectOption("Aiko Sato");
    await expect(d.getByTestId("task-history")).toContainText("Was Priya Raman");
    await d.getByRole("button", { name: "Close", exact: true }).last().click();
    await expect(page.getByText("Assigned to Aiko Sato")).toBeVisible();
  });
});
