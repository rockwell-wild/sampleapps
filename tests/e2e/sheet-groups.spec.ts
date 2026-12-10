import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/** An order with a desk (options), a bundle of two lines and one plain line, then its sheet. */
async function sheet(page: Page) {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  const accounts = await (await page.request.get("/api/v1/accounts")).json();
  const order = await (
    await page.request.post("/api/v1/orders", { data: { accountId: accounts.data[0].id } })
  ).json();
  const add = await page.request.post(`/api/v1/orders/${order.id}/lines/batch`, {
    data: {
      lines: [
        { productId: "altis-desk", qty: 2, termMonths: 0, group: "Workspace bundle" },
        { productId: "altis-chair", qty: 2, termMonths: 0, group: "Workspace bundle" },
        { productId: "altis-desk-mat", qty: 2, termMonths: 0 },
      ],
    },
  });
  expect(add.status()).toBe(201);
  await page.goto(`/quote-to-cash/orders/${order.id}/sheet`);
  await expect(page.getByRole("heading", { level: 1, name: "Pricing sheet" })).toBeVisible();
  return order.id as string;
}
const names = (page: Page) =>
  page
    .getByRole("row")
    .filter({ has: page.getByRole("gridcell", { name: /Altis/ }) })
    .allInnerTexts();

test("sheet: options show under a line, groups fold, lines reorder by drag and by button", async ({
  page,
}) => {
  const id = await sheet(page);
  const grid = page.getByTestId("pricing-grid");

  // the bundle is a group with a header and a subtotal
  const header = page.getByTestId("group-header");
  await expect(header).toContainText("Workspace bundle");
  await expect(header).toContainText("2 lines");

  // options of a configurable line are hidden until opened
  await expect(page.getByTestId("line-options")).toHaveCount(0);
  await grid.getByTestId("line-options-toggle").first().click();
  await expect(page.getByTestId("line-options")).toHaveCount(1);
  await expect(page.getByTestId("line-options")).toContainText(/Size|Top|Frame/i);
  const axe = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`),
  ).toEqual([]);
  // a second toggle on the toolbar opens every line that has options, and closes them again
  await page.getByTestId("toggle-options").click();
  await expect(page.getByTestId("toggle-options")).toContainText("Hide options");
  await page.getByTestId("toggle-options").click();
  await expect(page.getByTestId("line-options")).toHaveCount(0);

  // folding the group hides its lines and keeps the header
  await header.getByRole("button", { name: /Workspace bundle/ }).click();
  await expect(grid.getByText("Altis Standing Desk")).toHaveCount(0);
  await expect(grid.getByText("Altis Desk Mat")).toBeVisible();
  await page.getByTestId("toggle-groups").click();
  await expect(grid.getByText("Altis Standing Desk").first()).toBeVisible();

  // drag the mat (last line) above the desk (first line): it leaves nothing grouped by accident
  const before = await names(page);
  expect(before.findIndex((t) => t.includes("Desk Mat"))).toBeGreaterThan(0);
  const mat = page.getByRole("row").filter({ hasText: "Altis Desk Mat" });
  const desk = page.getByRole("row").filter({ hasText: "Altis Standing Desk" });
  await mat.getByTestId("line-grip").dragTo(desk, { targetPosition: { x: 40, y: 2 } });
  await expect
    .poll(async () => {
      const o = await (await page.request.get(`/api/v1/orders/${id}`)).json();
      return o.lines.map((l: { productId: string }) => l.productId);
    })
    .toEqual(["altis-desk-mat", "altis-desk", "altis-chair"]);
  // the mat took the group of the line it was dropped before (the desk's, so "Workspace bundle")
  const after = await (await page.request.get(`/api/v1/orders/${id}`)).json();
  expect(after.lines[0].group ?? null).toBe(after.lines[1].group ?? null);

  // the Move down button does the same without a mouse
  await mat.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Move down" }).click();
  await expect
    .poll(async () => {
      const o = await (await page.request.get(`/api/v1/orders/${id}`)).json();
      return o.lines.map((l: { productId: string }) => l.productId);
    })
    .toEqual(["altis-desk", "altis-desk-mat", "altis-chair"]);
});

test("sheet: group the selected lines, name it, then ungroup", async ({ page }) => {
  const id = await sheet(page);
  const rows = page.getByRole("row").filter({ hasText: "Altis" });
  await rows.filter({ hasText: "Altis Desk Mat" }).getByRole("checkbox").check();
  await page.getByTestId("group-selected").click();
  await page.getByTestId("group-name").fill("Extras");
  await page.getByRole("dialog").getByRole("button", { name: "Group", exact: true }).click();
  await expect(page.getByTestId("group-header").filter({ hasText: "Extras" })).toBeVisible();
  const o = await (await page.request.get(`/api/v1/orders/${id}`)).json();
  expect(o.lines.find((l: { productId: string }) => l.productId === "altis-desk-mat").group).toBe(
    "Extras",
  );

  await page.getByTestId("ungroup-selected").click();
  await expect(page.getByTestId("group-header").filter({ hasText: "Extras" })).toHaveCount(0);
  // sorting turns grouping off with a note instead of scrambling it
  await page.getByRole("button", { name: /^Net/ }).click();
  await expect(page.getByTestId("group-header")).toHaveCount(0);
  await expect(page.getByTestId("line-grip")).toHaveCount(0);
});

test("order page: groups fold, lines reorder by drag and by button, selected lines group", async ({
  page,
}) => {
  const id = await sheet(page);
  await page.goto(`/quote-to-cash/orders/${id}`);
  const cards = page.getByTestId("order-line");
  await expect(cards).toHaveCount(3);
  const label = page.getByTestId("line-group-label");
  await expect(label).toContainText("Workspace bundle");

  // fold the bundle: its two lines leave, the mat stays
  await label.getByRole("button").click();
  await expect(cards).toHaveCount(1);
  await label.getByRole("button").click();
  await expect(cards).toHaveCount(3);

  // drag the mat just above the chair (neighbours, so both stay in view for the whole drag)
  const order = () =>
    page.request
      .get(`/api/v1/orders/${id}`)
      .then((r) => r.json())
      .then((o) => o.lines.map((l: { productId: string }) => l.productId));
  await cards
    .filter({ hasText: "Altis Desk Mat" })
    .getByTestId("order-line-grip")
    .dragTo(cards.nth(1), { targetPosition: { x: 40, y: 8 } });
  await expect.poll(order).toEqual(["altis-desk", "altis-desk-mat", "altis-chair"]);

  // and back down with the button
  await page.getByRole("button", { name: "Move Altis Desk Mat down" }).click();
  await expect.poll(order).toEqual(["altis-desk", "altis-chair", "altis-desk-mat"]);
});

/** What another device of a shared workspace does: regroup the order behind this page's back. */
async function changeElsewhere(page: Page, id: string) {
  const o = await (await page.request.get(`/api/v1/orders/${id}`)).json();
  const r = await page.request.patch(`/api/v1/orders/${id}/arrange`, {
    data: {
      order: o.lines.map((l: { id: string }) => l.id),
      groups: { [o.lines[2].id]: "Changed elsewhere" },
      rev: o.rev,
    },
  });
  expect(r.status()).toBe(200);
}
const productIds = (page: Page, id: string) =>
  page.request
    .get(`/api/v1/orders/${id}`)
    .then((r) => r.json())
    .then((o) => o.lines.map((l: { productId: string }) => l.productId));
const CONFLICT = /changed elsewhere, so this change was not applied/;

test("order page: a move from an out-of-date view is refused, the latest order shows, and a retry works", async ({
  page,
}) => {
  const id = await sheet(page);
  await page.goto(`/quote-to-cash/orders/${id}`);
  await expect(page.getByTestId("order-line")).toHaveCount(3);
  await changeElsewhere(page, id);

  await page.getByRole("button", { name: "Move Altis Desk Mat up" }).click();
  await expect(page.getByRole("alert").filter({ hasText: CONFLICT })).toBeVisible();
  // nothing moved, and the other device's change is now on screen instead of being undone
  expect(await productIds(page, id)).toEqual(["altis-desk", "altis-chair", "altis-desk-mat"]);
  await expect(
    page.getByTestId("line-group-label").filter({ hasText: "Changed elsewhere" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Move Altis Desk Mat up" }).click();
  await expect
    .poll(() => productIds(page, id))
    .toEqual(["altis-desk", "altis-desk-mat", "altis-chair"]);
  await expect(page.getByText(CONFLICT)).toHaveCount(0);
});

test("sheet: a move from an out-of-date view is refused and the latest order shows", async ({
  page,
}) => {
  const id = await sheet(page);
  await changeElsewhere(page, id);
  const mat = page.getByRole("row").filter({ hasText: "Altis Desk Mat" });
  await mat.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Move up" }).click();
  await expect(page.getByText(CONFLICT)).toBeVisible();
  expect(await productIds(page, id)).toEqual(["altis-desk", "altis-chair", "altis-desk-mat"]);
  await expect(
    page.getByTestId("group-header").filter({ hasText: "Changed elsewhere" }),
  ).toBeVisible();
});
