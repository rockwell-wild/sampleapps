import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

async function axe(page: Page) {
  const r = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`),
  ).toEqual([]);
}

test.describe("global search", () => {
  test("Ctrl+K opens it with recent records, typing narrows, arrows and Enter open a record, Escape closes", async ({
    page,
  }) => {
    await page.goto("/quote-to-cash/account");
    await expect(page.getByLabel("Company name")).not.toHaveValue("");
    await page.keyboard.press("Control+k");
    const dialog = page.getByRole("dialog", { name: "Search" });
    await expect(dialog).toBeVisible();
    const box = dialog.getByRole("combobox");
    await expect(box).toBeFocused();
    await expect(dialog.getByRole("option").first()).toBeVisible(); // recent records
    await axe(page);

    await box.fill("ORD-0001");
    await expect(dialog.getByRole("option")).toHaveCount(1);
    await box.press("Enter");
    await expect(page).toHaveURL(/\/quote-to-cash\/orders\/ord_/);
    await expect(page.getByRole("heading", { level: 1, name: "ORD-0001" })).toBeVisible();

    // product by SKU, via the arrow keys
    await page.getByRole("button", { name: /^Search/ }).click();
    await box.fill("FV-PLAT");
    await expect(dialog.getByRole("option", { name: /^Fernvale Platform Software/ })).toBeVisible();
    await box.press("ArrowDown");
    await expect(
      dialog.getByRole("option", { name: /^Fernvale Platform Software/ }),
    ).toHaveAttribute("aria-selected", "true");
    await box.press("Enter");
    await expect(page).toHaveURL(/\/catalog\/fernvale-platform$/);

    // pages are searchable too
    await page.keyboard.press("Control+k");
    await box.fill("recycle");
    await dialog.getByRole("option", { name: /Recycle bin/ }).click();
    await expect(page).toHaveURL(/\/bin$/);

    // nothing found, then Escape
    await page.keyboard.press("Control+k");
    await box.fill("zzzz-nothing");
    await expect(dialog.getByText("No matches.")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });
});
