import AxeBuilder from "./axe";
import { expect, test, type Page } from "@playwright/test";

const PLATFORM_URL = "/quote-to-cash/catalog/ashgrove-ai-platform";

async function axe(page: Page) {
  const r = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`),
  ).toEqual([]);
}

test.describe("Ashgrove AI product line", () => {
  test("catalog search finds a product by a buyer's word for it", async ({ page }) => {
    await page.goto("/quote-to-cash/catalog");
    await page.getByPlaceholder("Search products").fill("copilot");
    const tiles = page.getByRole("list", { name: "Products" }).getByRole("listitem");
    await expect(tiles).toHaveCount(1);
    await expect(tiles.first()).toContainText("Ashgrove Assistant Seat");
  });

  test("platform builds price through the engine and rules explain what is unavailable", async ({
    page,
  }) => {
    await page.goto(PLATFORM_URL);
    const builds = page.getByTestId("builds");
    await expect(builds.getByRole("button")).toHaveCount(3);
    // The default selection is the Startup pilot: 50 Team blocks on Swift at $900.
    await expect(page.getByTestId("build-note")).toContainText("Startup pilot build");
    await expect(page.getByTestId("net-total")).toHaveText("$45,000.00");

    await builds.getByRole("button", { name: /^Regulated enterprise/ }).click();
    await expect(builds.getByRole("button", { name: /^Regulated enterprise/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    // 50 x (900 + 300 Enterprise + 1,400 Frontier + 150 zero retention + 200 residency) = 147,500,
    // plus the $4,800 audit export; SSO and SCIM are included with Enterprise, so waived.
    await expect(page.getByTestId("net-total")).toHaveText("$152,300.00");
    await expect(page.locator("label[for=opt-modules-sso_scim]")).toContainText("Included");

    // Dedicated capacity disables Priority throughput, with the reason next to it.
    await page.locator("label[for=opt-deployment-dedicated]").click();
    await expect(page.locator("#opt-modules-priority")).toHaveAttribute("aria-disabled", "true");
    await expect(page.locator("#opt-modules-priority-note")).toContainText("Dedicated capacity");
    await axe(page);
  });
});
