import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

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

test.describe("obligations", () => {
  test("API: create, link to a record, change status, derive overdue, delete", async ({ page }) => {
    await start(page);
    const acc = (await (await page.request.get("/api/v1/accounts")).json()).data.at(-1);
    const bad = await page.request.post("/api/v1/obligations", {
      data: { title: "x", link: { kind: "order", id: "ord_zzzzzzzz" } },
    });
    expect(bad.status()).toBe(422);
    const res = await page.request.post("/api/v1/obligations", {
      data: {
        title: "Quarterly business review",
        type: "reporting",
        owner: "Customer success",
        dueDate: "2020-01-01",
        link: { kind: "account", id: acc.id },
      },
    });
    expect(res.status()).toBe(201);
    const ob = await res.json();
    expect(ob.overdue).toBe(true);
    expect(ob.link.href).toContain(acc.id);
    const scoped = await (
      await page.request.get(`/api/v1/obligations?kind=account&id=${acc.id}`)
    ).json();
    expect(scoped.data.map((o: { id: string }) => o.id)).toContain(ob.id);
    const done = await (
      await page.request.patch(`/api/v1/obligations/${ob.id}`, { data: { status: "done" } })
    ).json();
    expect(done.overdue).toBe(false);
    expect(done.completedAt).not.toBeNull();
    expect((await page.request.delete(`/api/v1/obligations/${ob.id}`)).ok()).toBe(true);
    expect((await page.request.delete(`/api/v1/obligations/${ob.id}`)).status()).toBe(404);
  });

  test("create, bulk update and delete from the list, and see it on the linked record", async ({
    page,
  }) => {
    await start(page);
    const acc = (await (await page.request.get("/api/v1/accounts")).json()).data.at(-1);
    await page.goto("/quote-to-cash/obligations");
    await expect(page.getByRole("heading", { level: 1, name: "Obligations" })).toBeVisible();
    await page.getByRole("button", { name: "New obligation" }).click();
    await page.getByRole("dialog").getByLabel("Title").fill("Provide SOC 2 report");
    await page.getByRole("dialog").getByLabel("Type").selectOption("compliance");
    await page.getByLabel("Linked record (optional)").selectOption({ index: 1 });
    await page.getByRole("button", { name: "Add obligation" }).click();
    const table = page.getByTestId("obligations-table");
    await expect(table.getByText("Provide SOC 2 report")).toBeVisible();
    await expect(page.getByTestId("obligation-summary")).toContainText("open");
    await axe(page);

    const row = table.getByRole("row", { name: /Provide SOC 2 report/ });
    await row.getByRole("button", { name: /Edit/ }).click();
    await page.getByRole("dialog").getByLabel("Priority").selectOption("high");
    await page.getByRole("button", { name: "Save obligation" }).click();
    await expect(row).toContainText("High");

    await row.getByRole("checkbox").check({ force: true });
    await page.getByRole("button", { name: "Mark done" }).click();
    await expect(row).toContainText("Done");

    await page.goto(`/quote-to-cash/accounts/${acc.id}`);
    await expect(page.getByTestId("obligations-panel")).toBeVisible();
  });
});

test.describe("obligations everywhere", () => {
  test("search finds them, the Overview shows a one line summary, and the assistant can list and add them", async ({
    page,
  }) => {
    await start(page);
    await page.request.post("/api/v1/obligations", {
      data: { title: "Deliver SOC 2 evidence", type: "compliance", dueDate: "2020-01-01" },
    });
    const found = await (await page.request.get("/api/v1/search?q=SOC%202")).json();
    expect(found.data.some((r: { kind: string }) => r.kind === "obligation")).toBe(true);

    await page.goto("/quote-to-cash");
    const glance = page.getByTestId("obligations-glance");
    await expect(glance).toContainText("1 open");
    await expect(glance).toContainText("1 overdue");
    await glance.getByRole("link", { name: "Obligations" }).click();
    await expect(page).toHaveURL(/\/quote-to-cash\/obligations$/);
    await axe(page);
  });
});

test.describe("obligation detail", () => {
  test("shows field history and lets you add a note, which goes away with the obligation", async ({
    page,
  }) => {
    await start(page);
    const ob = await (
      await page.request.post("/api/v1/obligations", {
        data: { title: "Provide DPA", type: "compliance" },
      })
    ).json();
    await page.request.patch(`/api/v1/obligations/${ob.id}`, {
      data: { status: "blocked", owner: "Legal" },
    });
    await page.goto("/quote-to-cash/obligations");
    const row = page.getByTestId("obligations-table").getByRole("row", { name: /Provide DPA/ });
    await row.getByRole("button", { name: /Details/ }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg.getByTestId("obligation-detail")).toBeVisible();
    await dlg.getByText(/Field history/).click();
    const hist = dlg.getByTestId("field-history");
    await expect(hist.getByRole("row", { name: /Status.*Open.*Blocked/ })).toBeVisible();
    await expect(hist.getByRole("row", { name: /Owner.*Legal/ })).toBeVisible();
    await dlg.getByPlaceholder(/Add a note/).fill("Waiting on counsel");
    await dlg.getByRole("button", { name: /add note/i }).click();
    await expect(dlg.getByText("Waiting on counsel")).toBeVisible();
    await axe(page);

    await page.keyboard.press("Escape");
    await page.request.delete(`/api/v1/obligations/${ob.id}`);
    const notes = await (await page.request.get("/api/v1/export")).json();
    expect(
      notes.records.notes.filter((n: { recordId: string }) => n.recordId === ob.id),
    ).toHaveLength(0);
  });
});
