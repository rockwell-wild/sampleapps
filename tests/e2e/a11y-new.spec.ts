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

async function orderWithDesk(page: Page) {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  const accounts = await (await page.request.get("/api/v1/accounts")).json();
  const order = await (
    await page.request.post("/api/v1/orders", { data: { accountId: accounts.data.at(-1).id } })
  ).json();
  await page.request.post(`/api/v1/orders/${order.id}/lines`, {
    data: { productId: "pinecrest-analytics", qty: 50, termMonths: 12 },
  });
  return order.id as string;
}

for (const size of [
  { name: "desktop", width: 1280, height: 800 },
  { name: "phone", width: 390, height: 844 },
]) {
  test.describe(size.name, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    test("order page with deal health and sync, customer view, contract", async ({ page }) => {
      const id = await orderWithDesk(page);
      await page.goto(`/quote-to-cash/orders/${id}`);
      await expect(page.getByTestId("deal-health")).toBeVisible();
      await axe(page, "order");
      await page.getByTestId("sync-panel").getByRole("button", { name: "Show payloads" }).click();
      await axe(page, "order+sync");
      await page.goto(`/quote-to-cash/orders/${id}/proposal`);
      await expect(page.getByTestId("proposal")).toBeVisible();
      await axe(page, "customer view");
    });

    test("desk page and the demo player", async ({ page }) => {
      test.slow();
      await page.goto("/quote-to-cash/catalog/altis-desk?build=studio");
      await expect(page.getByTestId("desk-viewer")).toBeVisible();
      await axe(page, "desk");
      await page.getByTestId("run-demo").click();
      await expect(page.getByTestId("demo-player")).toBeVisible();
      // The first step creates an account and navigates to it. Quote-to-Cash renders per request, so
      // during that client navigation the old <title> can be gone before the new one is in place;
      // axe run in that window reports document-title. Wait for the navigation to settle first.
      await expect(page).toHaveURL(/\/quote-to-cash\/accounts\/acc_[a-z0-9]+/);
      await expect(page).toHaveTitle(/\S/);
      await axe(page, "demo player");
    });
  });
}
