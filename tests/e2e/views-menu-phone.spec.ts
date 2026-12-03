import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 390, height: 780 } });

test("the saved views menu stays on screen on a phone", async ({ page }) => {
  await page.request.post("/api/v1/tasks", { data: { title: "Call the customer" } });
  await page.goto("/quote-to-cash/tasks");
  await page.getByTestId("views-menu").locator("summary").click();
  const panel = page.getByTestId("views-menu").locator("div.absolute");
  await expect(panel).toBeVisible();
  const box = (await panel.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
});
