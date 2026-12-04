import { expect, test } from "@playwright/test";

test("order sync: see the payloads, send them signed to the inbox, find them under deliveries", async ({
  page,
}) => {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  const accountId = /acc_[a-z0-9]{8}/.exec(page.url())![0];
  const order = await (await page.request.post("/api/v1/orders", { data: { accountId } })).json();
  await page.request.post(`/api/v1/orders/${order.id}/lines`, {
    data: { productId: "pinecrest-analytics", qty: 120, termMonths: 12 },
  });
  await page.goto(`/quote-to-cash/orders/${order.id}`);
  const panel = page.getByTestId("sync-panel");
  await panel.getByRole("button", { name: "Show payloads" }).click();
  await expect(panel.getByTestId("json-view").first()).toContainText("Opportunity");
  await panel.getByRole("tab", { name: /ERP sales order/ }).click();
  await expect(panel.getByTestId("json-view").first()).toContainText("salesOrder");
  await panel.getByText("How a real integration signs in").click();
  await expect(panel).toContainText("grant_type=client_credentials");

  await panel.getByRole("button", { name: "Send to demo inbox" }).click();
  await expect(page.getByTestId("sync-sent")).toContainText("crm.opportunity.upsert");

  const hooks = (await (await page.request.get("/api/v1/webhooks")).json()).data as {
    body: string;
    signature: string;
    target: string;
  }[];
  expect(hooks).toHaveLength(2);
  expect(hooks.every((h) => h.target === "Demo inbox" && /^[0-9a-f]{64}$/.test(h.signature))).toBe(
    true,
  );
  expect(hooks.map((h) => JSON.parse(h.body).type).sort()).toEqual([
    "crm.opportunity.upsert",
    "erp.sales_order.create",
  ]);

  await panel.getByRole("link", { name: "See deliveries" }).click();
  await expect(page.getByTestId("webhook-list")).toBeVisible();
});
