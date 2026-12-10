import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 390, height: 780 } });

test("pages do not scroll sideways on a phone and pass axe", async ({ page }) => {
  test.slow();
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  const accounts = await (await page.request.get("/api/v1/accounts")).json();
  const order = await (
    await page.request.post("/api/v1/orders", { data: { accountId: accounts.data[0].id } })
  ).json();
  await page.request.post(`/api/v1/orders/${order.id}/lines`, {
    data: { productId: "tidewell-growth", qty: 200, termMonths: 36 },
  });
  await page.request.post("/api/v1/tasks", { data: { title: "Call the customer" } });
  const contract = await (
    await page.request.post("/api/v1/contracts", { data: { orderId: order.id } })
  ).json();

  const urls = [
    "/quote-to-cash",
    "/quote-to-cash/reports",
    "/quote-to-cash/reports/std_stages",
    "/quote-to-cash/admin/objects",
    "/quote-to-cash/admin/workflows",
    "/quote-to-cash/admin/access",
    "/quote-to-cash/tasks",
    "/quote-to-cash/orders",
    "/quote-to-cash/contracts",
    "/quote-to-cash/catalog/tidewell-growth",
    `/quote-to-cash/orders/${order.id}`,
    `/quote-to-cash/orders/${order.id}/quote`,
    `/quote-to-cash/contracts/${contract.id}`,
  ];
  for (const u of urls) {
    await page.goto(u);
    await page.waitForLoadState("networkidle");
    const extra = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(extra, `${u} scrolls sideways by ${extra}px`).toBeLessThanOrEqual(1);
    const axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(axe.violations.map((v) => `${u} ${v.id}`)).toEqual([]);
  }
});

test("the reports list filter popover stays on screen on a phone", async ({ page }) => {
  await page.goto("/quote-to-cash/reports");
  await page.getByTestId("filters-menu").locator("summary").click();
  const box = await page.getByTestId("filters-menu").locator("select").first().boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
});
