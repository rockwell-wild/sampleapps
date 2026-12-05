import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const nav = (page: Page) => page.getByRole("navigation", { name: "Quote-to-Cash" });

async function runAs(page: Page, label: string) {
  const reload = page.waitForEvent("load");
  await page.getByTestId("run-as").selectOption({ label });
  await reload;
  await expect(page.getByTestId("run-as")).toBeVisible();
}

test("Run as: a read only user sees a banner, loses Admin and is refused writes with a reason", async ({
  page,
}) => {
  await page.goto("/quote-to-cash/accounts");
  await expect(page.getByTestId("run-as")).toHaveValue("admin");
  await expect(nav(page).getByRole("link", { name: "Admin" })).toBeVisible();
  await expect(page.getByTestId("run-as-banner")).toHaveCount(0);

  await runAs(page, "Read Only");
  await expect(page.getByTestId("run-as-banner")).toContainText("Read Only");
  await expect(nav(page).getByRole("link", { name: "Admin" })).toHaveCount(0);

  // The button says it is unavailable; a direct API call is refused with the same reason.
  await expect(page.getByRole("button", { name: "New account" })).toBeDisabled();
  const refused = await page.request.post("/api/v1/accounts", { data: {} });
  expect(refused.status()).toBe(403);
  expect((await refused.json()).error.message).toContain(
    "Read Only is not allowed to create accounts",
  );

  // The way back is always there.
  await runAs(page, "System Administrator");
  await expect(nav(page).getByRole("link", { name: "Admin" })).toBeVisible();
  await page.getByRole("button", { name: "New account" }).click();
  await expect(page).toHaveURL(/\/accounts\/acc_/);
});

test("Customer Support loses the sidebar items it cannot read, and the admin page says why", async ({
  page,
}) => {
  await page.goto("/quote-to-cash/accounts");
  await runAs(page, "Customer Support");
  await expect(nav(page).getByRole("link", { name: "Accounts" })).toBeVisible();
  await expect(nav(page).getByRole("link", { name: "Orders" })).toHaveCount(0);
  await page.goto("/quote-to-cash/admin/access");
  await expect(page.getByTestId("no-setup")).toBeVisible();
});

test("a permission set adds a permission to a profile, enforced on the API", async ({ page }) => {
  await page.goto("/quote-to-cash/admin/access");
  await expect(page.getByTestId("no-permsets")).toBeVisible();
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(r.violations.map((v) => v.id)).toEqual([]);

  await page.getByTestId("new-permset").click();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("Name").fill("Can export");
  await dlg.getByLabel("Export all data").check();
  await dlg.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("permsets")).toContainText("Can export");

  await runAs(page, "Sales Rep");
  expect((await page.request.get("/api/v1/export")).status()).toBe(403);

  await page.goto("/quote-to-cash/admin/access");
  // A rep cannot change setup, so assign the set from the API as the rep would not be allowed to see this page.
  await expect(page.getByTestId("no-setup")).toBeVisible();
  const sets = (await (await page.request.get("/api/v1/access")).json()).permissionSets;
  await page.request.put("/api/v1/access", { data: { profile: "rep", sets: [sets[0].id] } });
  expect((await page.request.get("/api/v1/export")).status()).toBe(200);
  expect((await page.request.get("/api/v1/bin")).status()).toBe(403);
});

test("the assistant is held to the same profile", async ({ page }) => {
  await page.goto("/quote-to-cash/accounts");
  await runAs(page, "Read Only");
  await page.getByTestId("chat-toggle").click();
  await page.getByLabel("Message the assistant").fill("create a new account");
  await page.getByRole("button", { name: "Send" }).click();
  const tool = page.locator('[data-testid="chat-tool"][data-tool="create_account"]');
  await expect(tool).toContainText("failed", { timeout: 15_000 });
  await expect(page.getByTestId("chat-drawer")).toContainText(
    "Read Only is not allowed to create accounts",
  );
  expect((await (await page.request.get("/api/v1/accounts")).json()).data).toHaveLength(0);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 780 } });
  test("Run as fits and the access page does not scroll sideways", async ({ page }) => {
    await page.goto("/quote-to-cash/admin/access");
    await expect(page.getByTestId("run-as")).toBeVisible();
    await page.getByRole("button", { name: "New permission set" }).click();
    await page.getByRole("button", { name: "Cancel" }).click();
    const extra = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(extra).toBeLessThanOrEqual(1);
  });
});

test("buttons a profile may not use are disabled with the reason", async ({ page }) => {
  await page.goto("/quote-to-cash/accounts");
  await runAs(page, "Read Only");
  const add = page.getByRole("button", { name: "New account" });
  await expect(add).toBeDisabled();
  await expect(add).toHaveAttribute("title", /Read Only is not allowed to create accounts/);
  await runAs(page, "System Administrator");
  await expect(page.getByRole("button", { name: "New account" })).toBeEnabled();
});

test("a rep cannot approve a discount but can ask for approval", async ({ page }) => {
  await page.goto("/quote-to-cash/accounts");
  const acct = await (await page.request.post("/api/v1/accounts", { data: {} })).json();
  const order = await (
    await page.request.post("/api/v1/orders", { data: { accountId: acct.id } })
  ).json();
  await page.request.post(`/api/v1/orders/${order.id}/lines`, {
    data: { productId: "tidewell-growth", qty: 200, termMonths: 36 },
  });
  await page.request.put("/api/v1/access", { data: { profile: "rep", sets: [] } });
  const decide = (action: string) =>
    page.request.post(`/api/v1/orders/${order.id}/approval`, { data: { action } });
  expect((await decide("approve")).status()).toBe(403);
  // Not over the discount limit here, so asking is a state error (409), not a permission error.
  expect((await decide("request")).status()).not.toBe(403);
});
