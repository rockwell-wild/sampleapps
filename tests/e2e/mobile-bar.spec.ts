import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 } });

test("phone: the Quote-to-Cash top bar is one row of icon buttons that keep their names", async ({
  page,
}) => {
  await page.goto("/quote-to-cash/account");
  const names = ["Search", "About this app", "Assistant", "Reset to blank"];
  const tops: number[] = [];
  for (const n of names) {
    const b = page.getByRole("button", { name: new RegExp(`^${n}`) }).first();
    await expect(b).toBeVisible();
    const box = (await b.boundingBox())!;
    expect(box.width).toBeLessThan(60);
    tops.push(Math.round(box.y));
  }
  expect(new Set(tops).size).toBe(1);
});

test("phone: Family Tree folds secondary tools behind More tools", async ({ page }) => {
  await page.goto("/family-tree");
  const more = page.getByRole("button", { name: "More tools" });
  await expect(more).toBeVisible();
  await expect(page.getByRole("button", { name: "Expand all" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "GEDCOM" })).toHaveCount(0);
  await more.click();
  await expect(page.getByRole("button", { name: "Expand all" })).toBeVisible();
  await expect(page.getByRole("button", { name: "GEDCOM", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Fewer tools" })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
});
