import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("tour: stepper moves through steps, focuses the heading, and links to the apps", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("link", { name: /guided tour/i }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Guided tour" })).toBeVisible();
  const step = page.getByTestId("tour-step");
  await expect(step).toContainText("Step 1 of 15");
  await expect(page.getByRole("button", { name: "Previous" })).toBeDisabled();
  await page.getByRole("button", { name: "Next" }).click();
  await expect(step).toContainText("Step 2 of 15");
  await expect(step.getByRole("heading", { level: 2 })).toBeFocused();
  await page.getByRole("button", { name: /Step 15/ }).click();
  await expect(page.getByRole("button", { name: "Next" })).toBeDisabled();
  await page.getByRole("button", { name: /Family Tree, about 2 minutes/ }).click();
  await expect(step).toContainText("Step 1 of 6");
  await step.getByRole("link", { name: "Open the tree" }).click();
  await expect(page).toHaveURL(/\/family-tree$/);
});

for (const scheme of ["light", "dark"] as const) {
  test(`tour and About drawers pass axe in ${scheme}`, async ({ browser }) => {
    const ctx = await browser.newContext({ colorScheme: scheme, reducedMotion: "reduce" });
    const page = await ctx.newPage();
    const axe = () =>
      new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
    await page.goto("/tour");
    expect((await axe()).violations).toEqual([]);

    await page.goto("/family-tree");
    await page.getByTestId("about-family").click();
    const dlg = page.getByRole("dialog", { name: "About Family Tree Builder" });
    await expect(dlg).toBeVisible();
    await expect(dlg.getByRole("img", { name: "Family Tree architecture" })).toBeVisible();
    await expect(dlg).toContainText("What is simplified");
    expect((await axe()).violations).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(dlg).toBeHidden();

    await page.goto("/quote-to-cash/account");
    await page.getByTestId("about-q2c").click();
    const q = page.getByRole("dialog", { name: "About Quote-to-Cash" });
    await expect(q.getByRole("img", { name: "Quote-to-Cash architecture" })).toBeVisible();
    expect((await axe()).violations).toEqual([]);
    await ctx.close();
  });
}
