import AxeBuilder from "./axe";
import { expect, test, type Page } from "@playwright/test";
import { ownVisitor } from "./visitor";

ownVisitor(test);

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
  await expect(page.getByTestId("run-as")).toHaveValue("u_admin");
  await expect(nav(page).getByRole("link", { name: "Admin" })).toBeVisible();
  await expect(page.getByTestId("run-as-banner")).toHaveCount(0);

  await runAs(page, "Dana Whitfield, Read Only");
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
  await runAs(page, "Jordan Reyes, System Administrator");
  await expect(nav(page).getByRole("link", { name: "Admin" })).toBeVisible();
  await page.getByRole("button", { name: "New account" }).click();
  await expect(page).toHaveURL(/\/accounts\/acc_/);
});

test("Customer Support loses the sidebar items it cannot read, and the admin page says why", async ({
  page,
}) => {
  await page.goto("/quote-to-cash/accounts");
  await runAs(page, "Sam Novak, Customer Support");
  await expect(nav(page).getByRole("link", { name: "Accounts" })).toBeVisible();
  await expect(nav(page).getByRole("link", { name: "Orders" })).toHaveCount(0);
  await page.goto("/quote-to-cash/admin/access");
  await expect(page.getByTestId("no-setup")).toBeVisible();
});

test("a permission set adds a permission to a profile, enforced on the API", async ({ page }) => {
  await page.goto("/quote-to-cash/admin/access");
  await expect(page.getByTestId("no-permsets")).toBeVisible();
  const r = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(r.violations.map((v) => v.id)).toEqual([]);

  await page.getByTestId("new-permset").click();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("Name").fill("Can export");
  await dlg.getByLabel("Export all data").check();
  await dlg.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("permsets")).toContainText("Can export");

  await runAs(page, "Avery Chen, Sales Rep");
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
  await runAs(page, "Dana Whitfield, Read Only");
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
  await runAs(page, "Dana Whitfield, Read Only");
  const add = page.getByRole("button", { name: "New account" });
  await expect(add).toBeDisabled();
  // The reason is reachable: the button keeps focus and describes itself (review finding P2-13).
  await expect(add).toHaveAccessibleDescription(/Read Only is not allowed to create accounts/);
  await add.focus();
  await expect(add).toBeFocused();
  await expect(page.getByRole("tooltip")).toHaveText(/Read Only is not allowed to create accounts/);
  await add.click({ force: true });
  await expect(page).toHaveURL(/\/quote-to-cash\/accounts$/);
  await runAs(page, "Jordan Reyes, System Administrator");
  await expect(page.getByRole("button", { name: "New account" })).toBeEnabled();
});

test("a rep cannot approve a discount but can ask for approval", async ({ page }) => {
  await page.goto("/quote-to-cash/accounts");
  const newOrder = async () => {
    const acct = await (await page.request.post("/api/v1/accounts", { data: {} })).json();
    const order = await (
      await page.request.post("/api/v1/orders", { data: { accountId: acct.id } })
    ).json();
    await page.request.post(`/api/v1/orders/${order.id}/lines`, {
      data: { productId: "tidewell-growth", qty: 200, termMonths: 36 },
    });
    return order.id as string;
  };
  const decide = (id: string, action: string) =>
    page.request.post(`/api/v1/orders/${id}/approval`, { data: { action } });
  const adminOrder = await newOrder();
  await page.request.put("/api/v1/access", { data: { profile: "rep", sets: [] } });
  const own = await newOrder();
  expect((await decide(own, "approve")).status()).toBe(403);
  // Not over the discount limit here, so asking is a state error (409), not a permission error.
  expect((await decide(own, "request")).status()).not.toBe(403);
  // Asking changes the order, so on a colleague's order it is refused (review finding P2-11).
  const other = await decide(adminOrder, "request");
  expect(other.status()).toBe(403);
  expect((await other.json()).error.message).toContain("belongs to");
});

test("a rep sends a large contract for approval; Approve is disabled with the reason", async ({
  page,
}) => {
  await page.goto("/quote-to-cash/accounts");
  await page.request.put("/api/v1/access", { data: { profile: "rep", sets: [] } });
  const acct = await (await page.request.post("/api/v1/accounts", { data: {} })).json();
  const order = await (
    await page.request.post("/api/v1/orders", { data: { accountId: acct.id } })
  ).json();
  await page.request.post(`/api/v1/orders/${order.id}/lines`, {
    data: { productId: "pinecrest-analytics", qty: 2000, termMonths: 36 },
  });
  const c = await (
    await page.request.post("/api/v1/contracts", { data: { orderId: order.id } })
  ).json();
  await page.request.post(`/api/v1/contracts/${c.id}/transition`, { data: { to: "in_review" } });

  await page.goto(`/quote-to-cash/contracts/${c.id}`);
  const approve = page.getByRole("button", { name: "Approve", exact: true });
  await expect(approve).toBeDisabled();
  await expect(page.locator("#approve-blocked")).toContainText(
    "Sales Rep is not allowed to approve discounts and contracts.",
  );
  await expect(approve).toHaveAttribute("aria-describedby", /(^| )approve-blocked( |$)/);
  await expect(approve).toHaveAccessibleDescription(/Sales Rep is not allowed to approve/);
  const r = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(r.violations.map((v) => v.id)).toEqual([]);
  const refused = await page.request.post(`/api/v1/contracts/${c.id}/transition`, {
    data: { to: "approved" },
  });
  expect(refused.status()).toBe(403);

  await runAs(page, "Morgan Lee, Sales Manager");
  await expect(approve).toBeEnabled();
  await expect(page.locator("#approve-blocked")).toHaveCount(0);
  await approve.click();
  await expect(page.getByRole("button", { name: "Sign" })).toBeVisible();
});

test.describe("ownership", () => {
  const load = (page: Page) => page.request.post("/api/v1/samples", { data: { kind: "deals" } });

  test("My orders narrows the list, owners are shown, and others' records are read only", async ({
    page,
  }) => {
    await page.goto("/quote-to-cash/orders");
    expect((await load(page)).ok()).toBe(true);
    await runAs(page, "Avery Chen, Sales Rep");
    await expect(page.getByRole("columnheader", { name: /Owner/ })).toBeVisible();
    const rows = page.getByTestId("orders-table").locator("tbody tr");
    // Count against the API, not the first render: the sample deals can still be arriving.
    const listed = (await (await page.request.get("/api/v1/orders")).json()).data as {
      ownerId: string;
    }[];
    const ownedByAvery = listed.filter((o) => o.ownerId === "u_rep1").length;
    expect(ownedByAvery).toBeGreaterThan(0);
    expect(ownedByAvery).toBeLessThan(listed.length);
    await expect(rows).toHaveCount(listed.length);
    await page.getByTestId("mine-toggle").click();
    await expect(page.getByTestId("mine-toggle")).toHaveAttribute("aria-pressed", "true");
    await expect(rows).toHaveCount(ownedByAvery);
    for (const t of await rows.locator("td:nth-child(4), td:nth-child(3)").allTextContents())
      expect(t).not.toMatch(/Riley Okafor|Morgan Lee/);

    // An order someone else owns reads fine but refuses edits, with the owner named.
    const orders = (await (await page.request.get("/api/v1/orders")).json()).data as {
      id: string;
      ownerId: string;
    }[];
    const theirs = orders.find((o) => o.ownerId !== "u_rep1")!;
    const refused = await page.request.post(`/api/v1/orders/${theirs.id}/lines`, {
      data: { productId: "tidewell-growth", qty: 1, termMonths: 12 },
    });
    expect(refused.status()).toBe(403);
    expect((await refused.json()).error.message).toMatch(/belongs to/);
    expect((await page.request.get(`/api/v1/orders/${theirs.id}`)).status()).toBe(200);

    // A manager can change it.
    await page.request.put("/api/v1/access", { data: { user: "u_mgr", sets: [] } });
    expect(
      (
        await page.request.post(`/api/v1/orders/${theirs.id}/lines`, {
          data: { productId: "tidewell-growth", qty: 1, termMonths: 12 },
        })
      ).status(),
    ).not.toBe(403);
  });

  test("a rep cannot amend a colleague's signed contract; Amend says whose it is", async ({
    page,
  }) => {
    await page.goto("/quote-to-cash/contracts");
    expect((await load(page)).ok()).toBe(true);
    const contracts = (await (await page.request.get("/api/v1/contracts")).json()).data as {
      id: string;
      ownerId?: string;
      status: string;
      kind: string;
    }[];
    const theirs = contracts.find(
      (c) => c.kind === "master" && c.status === "active" && c.ownerId && c.ownerId !== "u_rep1",
    )!;
    await runAs(page, "Avery Chen, Sales Rep");
    await page.goto(`/quote-to-cash/contracts/${theirs.id}`);
    const amend = page.getByRole("button", { name: "Amend", exact: true });
    await expect(amend).toBeDisabled();
    await expect(page.locator("#amend-blocked")).toContainText("belongs to");
    const r = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(r.violations.map((v) => v.id)).toEqual([]);
    const refused = await page.request.post(`/api/v1/contracts/${theirs.id}/amendments`, {
      data: { mode: "terms" },
    });
    expect(refused.status()).toBe(403);
  });

  test("the dashboard can show just my records", async ({ page }) => {
    await page.goto("/quote-to-cash");
    expect((await load(page)).ok()).toBe(true);
    await runAs(page, "Riley Okafor, Sales Rep");
    const region = page.getByRole("region", { name: "Closed won", exact: true });
    await expect(region).toBeVisible();
    const before = await region.innerText();
    await page.getByLabel("Records").selectOption("mine");
    await expect(page.getByTestId("as-of")).toContainText("As of");
    await expect(region).not.toHaveText(before);
  });

  test("a manager changes an owner from the record, the assistant is held to the same rule", async ({
    page,
  }) => {
    await page.goto("/quote-to-cash/accounts");
    expect((await load(page)).ok()).toBe(true);
    const accounts = (await (await page.request.get("/api/v1/accounts")).json()).data as {
      id: string;
      ownerId: string;
    }[];
    const acct = accounts[0]!;

    // A rep gets no control, and the assistant is refused.
    await runAs(page, "Avery Chen, Sales Rep");
    await page.goto(`/quote-to-cash/accounts/${acct.id}`);
    await expect(
      page.getByTestId("record-title").or(page.getByRole("heading").first()),
    ).toBeVisible();
    await expect(page.getByTestId("owner-control")).toHaveCount(0);
    await page.getByTestId("chat-toggle").click();
    await page.getByLabel("Message the assistant").fill(`reassign ${acct.id} to Riley`);
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByTestId("chat-drawer")).toContainText("not allowed", { timeout: 15_000 });

    // A manager changes it on the page.
    await page.getByTestId("chat-toggle").click();
    await runAs(page, "Morgan Lee, Sales Manager");
    await page.goto(`/quote-to-cash/accounts/${acct.id}`);
    const reload = page.waitForEvent("load");
    await page.getByLabel("Change account owner").selectOption({ label: "Riley Okafor" });
    await reload;
    const after = await (await page.request.get(`/api/v1/accounts/${acct.id}`)).json();
    expect(after.ownerId).toBe("u_rep2");
  });
});

test.describe("empty states", () => {
  test("a blank Overview offers examples and fills in without leaving the page", async ({
    page,
  }) => {
    await page.goto("/quote-to-cash");
    const box = page.getByTestId("dashboard-empty");
    await expect(box).toBeVisible();
    await box.getByRole("button", { name: "Load closed-won deals" }).click();
    await expect(page.getByTestId("dashboard-empty")).toBeHidden();
    await expect(page.getByRole("region", { name: "Closed won", exact: true })).toBeVisible();
  });

  test("an empty list offers examples, and a profile without setup is told who can load them", async ({
    page,
  }) => {
    await page.goto("/quote-to-cash/orders");
    await expect(page.getByTestId("load-examples")).toContainText("Or start from examples");
    await runAs(page, "Avery Chen, Sales Rep");
    const box = page.getByTestId("load-examples");
    await expect(box).toContainText("not allowed to change setup");
    await expect(box.getByRole("button")).toHaveCount(0);
  });
});

test("Refresh in the top bar pulls in a record created elsewhere", async ({ page }) => {
  // The list must have loaded before the record is created elsewhere, or it would already be in it.
  const listed = page.waitForResponse(
    (r) => new URL(r.url()).pathname === "/api/v1/accounts" && r.request().method() === "GET",
  );
  await page.goto("/quote-to-cash/accounts");
  await listed;
  await expect(page.getByTestId("refresh-records")).toHaveCount(1);
  const res = await page.request.post("/api/v1/accounts", { data: {} });
  expect(res.ok()).toBe(true);
  const created = (await res.json()) as { id: string; name: string };
  // by id: a generated name can repeat a sample account's
  const row = page.locator(`a[href="/quote-to-cash/accounts/${created.id}"]`);
  await expect(row).toHaveCount(0);
  await page.getByTestId("refresh-records").click();
  await expect(row.first()).toBeVisible();
});
