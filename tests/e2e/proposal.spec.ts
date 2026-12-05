import { expect, test } from "@playwright/test";

async function deskOrder(page: import("@playwright/test").Page, discountBps = 0) {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  const accountId = /acc_[a-z0-9]{8}/.exec(page.url())![0];
  const api = page.request;
  const order = await (await api.post("/api/v1/orders", { data: { accountId } })).json();
  const add = async (productId: string, selection?: Record<string, string>) =>
    (
      await api.post(`/api/v1/orders/${order.id}/lines`, {
        data: { productId, qty: 2, termMonths: 0, selection },
      })
    ).json();
  const withDesk = await add("altis-desk", {
    size: "w180",
    top: "oak",
    frame: "navy",
    monitors: "one",
    backboard: "slate",
    light: "led",
  });
  await add("altis-chair", { color: "navy" });
  if (discountBps)
    await api.patch(`/api/v1/orders/${order.id}/lines`, {
      data: { edits: [{ lineId: withDesk.lines[0].id, adjust: { discountBps } }] },
    });
  return order.id as string;
}

test("the quote shows the configured desk with its chair", async ({ page }) => {
  const id = await deskOrder(page);
  await page.goto(`/quote-to-cash/orders/${id}/quote`);
  const fig = page.getByTestId("quote-document").getByTestId("desk-figure");
  await expect(fig).toHaveCount(1);
  await expect(fig).toContainText("180 centimetre oak top");
  await expect(fig).toContainText("an office chair");
});

test("customer view: accept creates the contract; request changes records a task", async ({
  page,
}) => {
  const id = await deskOrder(page);
  await page.goto(`/quote-to-cash/orders/${id}`);
  await page.getByRole("link", { name: "Customer view" }).click();
  await expect(page).toHaveURL(/\/proposal$/);
  const prop = page.getByTestId("proposal");
  await expect(prop.getByTestId("desk-figure")).toBeVisible();
  await expect(prop.getByTestId("proposal-total")).toBeVisible();
  await expect(prop).not.toContainText(/margin|cost/i);

  await prop.getByRole("button", { name: "Request changes" }).click();
  await prop.getByLabel("What would you like changed?").fill("Can we get a walnut top?");
  await prop.getByRole("button", { name: "Send request" }).click();
  await expect(page.getByTestId("changes-sent")).toBeVisible();
  const tasks = (await (await page.request.get("/api/v1/tasks")).json()).data as {
    title: string;
    note: string;
  }[];
  expect(tasks.some((t) => /asked for changes/.test(t.title) && /walnut/.test(t.note))).toBe(true);

  await prop.getByRole("button", { name: "Accept and continue" }).click();
  await expect(page).toHaveURL(/\/contracts\/ctr_/);
});

test("a proposal with an unapproved discount cannot be accepted", async ({ page }) => {
  const id = await deskOrder(page, 2500);
  await page.goto(`/quote-to-cash/orders/${id}/proposal`);
  await expect(page.getByRole("button", { name: "Accept and continue" })).toBeDisabled();
  await expect(page.getByRole("note")).toContainText("waiting on approval");
});

test("an uplift line with no discount shows no saving on the proposal (P2-10)", async ({
  page,
}) => {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  const accountId = /acc_[a-z0-9]{8}/.exec(page.url())![0];
  const order = await (await page.request.post("/api/v1/orders", { data: { accountId } })).json();
  await page.request.post(`/api/v1/orders/${order.id}/lines`, {
    data: { productId: "tidewell-vault", qty: 5, termMonths: 48 },
  });
  await page.goto(`/quote-to-cash/orders/${order.id}/proposal`);
  await expect(page.getByText("Tidewell").first()).toBeVisible();
  await expect(page.getByTestId("proposal-saving")).toHaveCount(0);
  await expect(page.getByText(/You save -/)).toHaveCount(0);
});
