import AxeBuilder from "./axe";
import { expect, test, type Page } from "@playwright/test";

async function axe(page: Page) {
  const r = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`),
  ).toEqual([]);
}

test.describe("account", () => {
  test("generates an account, validates inline, saves, regenerates", async ({ page }) => {
    await page.goto("/quote-to-cash/account");
    const name = page.getByLabel("Company name");
    await expect(name).not.toHaveValue("");
    await axe(page);

    // inline validation
    await name.fill("");
    await name.blur();
    await expect(page.getByText("Required").first()).toBeVisible();
    await expect(name).toHaveAttribute("aria-invalid", "true");
    await page.getByLabel("Email").fill("not-an-email");
    await page.getByLabel("Email").blur();
    await expect(page.getByText("Enter a valid email")).toBeVisible();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(
      page.getByRole("alert").filter({ hasText: "Fix the highlighted fields" }),
    ).toBeVisible();

    // valid edit saves
    await name.fill("Thornby Test Works Ltd");
    await page.getByLabel("Email").fill("pat.test@thornby.example");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Account saved.")).toBeVisible();
    await expect(page.getByText("Saved (revision 2)")).toBeVisible();

    // reload keeps the saved value (server-side session state)
    await page.reload();
    await expect(page.getByLabel("Company name")).toHaveValue("Thornby Test Works Ltd");

    // regenerate
    await page.getByRole("button", { name: "Regenerate" }).click();
    await expect(page.getByText("Generated a new fictional account.")).toBeVisible();
    await expect(page.getByLabel("Company name")).not.toHaveValue("Thornby Test Works Ltd");
  });

  test("create order navigates to the order", async ({ page }) => {
    await page.goto("/quote-to-cash/account");
    await expect(page.getByLabel("Company name")).not.toHaveValue("");
    await page.getByRole("button", { name: "Start an order" }).click();
    await expect(page).toHaveURL(/\/quote-to-cash\/orders\/ord_/);
    await expect(page.getByRole("heading", { level: 1, name: /^ORD-000[2-9]$/ })).toBeVisible();
  });
});

test.describe("catalog", () => {
  test("lists products, searches and filters, passes axe", async ({ page }) => {
    await page.goto("/quote-to-cash/catalog");
    await expect(page.getByRole("list", { name: "Products" }).getByRole("listitem")).toHaveCount(
      21,
    );
    await axe(page);
    await page.getByLabel("Search products").fill("rebate");
    await expect(page.getByRole("list", { name: "Products" }).getByRole("listitem")).toHaveCount(2);
    await expect(page.getByRole("link", { name: "Marlowe Care Plan" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Ashgrove Committed Capacity" })).toBeVisible();
    await page.getByLabel("Search products").fill("");
    await page.getByRole("button", { name: "Hardware" }).click();
    await expect(page.getByRole("list", { name: "Products" }).getByRole("listitem")).toHaveCount(5);
    await page.getByLabel("Search products").fill("zzzz");
    const empty = page.getByTestId("catalog-empty");
    await expect(empty).toContainText("No products found");
    await expect(empty).toContainText(
      'Nothing in the catalog matches “zzzz” with category Hardware',
    );
    await empty.getByRole("button", { name: "Clear search and filters" }).click();
    await expect(page.getByLabel("Search products")).toHaveValue("");
    await expect(page.getByRole("list", { name: "Products" }).getByRole("listitem")).toHaveCount(
      21,
    );
  });
});

test.describe("product pricing", () => {
  test("volume discount waterfall and trace", async ({ page }) => {
    await page.goto("/quote-to-cash/catalog/pinecrest-analytics");
    await page.getByRole("button", { name: /120 seats/ }).click();
    await expect(page.getByTestId("net-total")).toHaveText("$10,368.00");
    await expect(page.getByRole("img", { name: /Price waterfall/ })).toBeVisible();
    const trace = page.getByRole("table", { name: /Price trace/ });
    await expect(trace.getByRole("row", { name: /Volume discount \(10%\)/ })).toBeVisible();
    await axe(page);
    // hide margin
    await expect(page.getByTestId("margin")).toHaveText("72.2%");
    await page.getByLabel("Show cost and margin").uncheck();
    await expect(page.getByTestId("margin")).toHaveCount(0);
    await expect(trace.getByRole("columnheader", { name: "Margin" })).toHaveCount(0);
  });

  test("promotion eligibility explains why it was skipped", async ({ page }) => {
    await page.goto("/quote-to-cash/catalog/pinecrest-workflow");
    await page.getByLabel(/^Quantity/).fill("5");
    await expect(
      page.getByText("Not applied: requires at least 10 users (you have 5)"),
    ).toBeVisible();
  });

  test("rebate edge: one seat short, then crossing the threshold", async ({ page }) => {
    await page.goto("/quote-to-cash/catalog/marlowe-care");
    await page.getByRole("button", { name: /208 seats/ }).click();
    await expect(page.getByText(/\$80\.00 below the \$50,000\.00 threshold/)).toBeVisible();
    await expect(page.getByTestId("effective-net")).toHaveCount(0);
    await page.getByRole("button", { name: /209 seats/ }).click();
    await expect(page.getByTestId("net-total")).toHaveText("$50,160.00");
    await expect(page.getByTestId("effective-net")).toHaveText("$48,153.60");
  });

  test("ramp schedule table and chart", async ({ page }) => {
    await page.goto("/quote-to-cash/catalog/tidewell-growth");
    const sched = page.getByRole("table", { name: /Quantity ramps by contract year/ });
    await expect(sched.getByRole("row")).toHaveCount(5); // header + 3 years + total
    await expect(sched.getByRole("row", { name: /^1 100/ })).toBeVisible();
    await expect(page.getByRole("img", { name: /Net amount by contract year/ })).toBeVisible();
    await axe(page);
  });

  test("uplift cap is visible in the schedule", async ({ page }) => {
    await page.goto("/quote-to-cash/catalog/tidewell-vault");
    await expect(page.getByText("Cap applied")).toHaveCount(2);
    await expect(page.getByText(/Cap of 15% reached in year 3/)).toBeVisible();
  });
});

test.describe("configurable product rules", () => {
  test("explains why options are unavailable and updates price", async ({ page }) => {
    await page.goto("/quote-to-cash/catalog/fernvale-platform");
    await axe(page);
    const sso = page.getByLabel(/Single sign-on/);
    // default edition is Professional: SSO allowed
    await expect(sso).not.toHaveAttribute("aria-disabled", "true");
    const before = await page.getByTestId("net-total").textContent();
    await sso.check();
    await expect(page.getByTestId("net-total")).not.toHaveText(before!);

    // Starter blocked while SSO selected, with the reason
    const starter = page.getByLabel(/^Starter/);
    await expect(starter).toHaveAttribute("aria-disabled", "true");
    await expect(
      page.getByText("Single sign-on requires the Professional or Enterprise edition."),
    ).toBeVisible();
    await starter.click({ force: true });
    await expect(page.getByLabel(/^Professional/)).toBeChecked();

    // Enterprise auto-includes audit logs
    await page.getByLabel(/^Enterprise/).check();
    await expect(page.getByLabel(/Audit logs/)).toBeChecked();
    await expect(
      page.getByText("Audit logs are included with the Enterprise edition."),
    ).toBeVisible();
    await expect(page.getByLabel(/Audit logs/)).toHaveAttribute("aria-disabled", "true");
    await axe(page);
  });

  test("group maximum disables the third module with a reason", async ({ page }) => {
    await page.goto("/quote-to-cash/catalog/fernvale-platform");
    await page.getByLabel(/^Analytics/).check();
    await page.getByLabel(/^Automation/).check();
    await expect(page.getByLabel(/Single sign-on/)).toHaveAttribute("aria-disabled", "true");
    await expect(
      page.getByText(/Professional supports at most two of Analytics, Automation and SSO/).first(),
    ).toBeVisible();
  });

  test("tier mismatch shows errors instead of a price", async ({ page }) => {
    await page.goto("/quote-to-cash/catalog/fernvale-platform");
    await page.getByLabel(/^Quantity/).fill("300");
    await expect(page.getByText("The Medium tier covers 26 to 250 users.").first()).toBeVisible();
    await expect(page.getByTestId("net-total")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Add to cart" })).toBeDisabled();
  });

  test("keyboard: options are reachable and operable without a mouse", async ({ page }) => {
    await page.goto("/quote-to-cash/catalog/altis-desk");
    await page.getByLabel(/^150 cm/).focus();
    await page.keyboard.press("ArrowRight"); // radio group navigation -> 180 cm
    await expect(page.getByLabel(/^180 cm/)).toBeChecked();
    // 120 cm + cable tray disabled with reason
    await page.getByLabel(/^120 cm/).check();
    await expect(page.getByLabel(/Cable tray/)).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByText("The cable tray does not fit the 120 cm top.")).toBeVisible();
  });
});

test.describe("order flow", () => {
  test("add priced lines to an order, view the trace, remove, reset to blank", async ({ page }) => {
    await page.goto("/quote-to-cash/account");
    await expect(page.getByLabel("Company name")).not.toHaveValue("");

    await page.goto("/quote-to-cash/catalog/marlowe-care");
    await page.getByRole("button", { name: /250 seats/ }).click();
    await expect(page.getByRole("button", { name: "Add to cart" })).toBeEnabled();
    await page.getByRole("button", { name: "Add to cart" }).click();
    await expect(page.getByTestId("added-banner")).toContainText("Added to the cart (1 item)");
    await expect(page.getByTestId("product-cart")).toContainText("Marlowe Care Plan");
    await page.getByRole("button", { name: "Go to pricing sheet" }).click();
    await expect(page).toHaveURL(/\/orders\/ord_[a-z0-9]+\/sheet$/);
    await page
      .getByTestId("sheet-cart")
      .getByRole("button", { name: "Add 1 item to the order" })
      .click();
    await expect(page.getByTestId("sheet-cart")).toHaveCount(0);
    await page.getByRole("link", { name: "Back to order" }).click();

    await expect(page.getByRole("heading", { level: 1, name: /^ORD-000[2-9]$/ })).toBeVisible();
    await expect(page.getByRole("heading", { level: 3, name: "Marlowe Care Plan" })).toBeVisible();
    await page.getByText("Price trace").first().click();
    await expect(page.getByRole("table", { name: /Price trace/ })).toBeVisible();
    await axe(page);

    await page.getByRole("button", { name: "Remove Marlowe Care Plan" }).click();
    await expect(page.getByTestId("proposal-empty")).toBeVisible();

    // Reset to blank wipes the session and leaves it empty
    page.once("dialog", (d) => void d.accept());
    await page.goto("/quote-to-cash/settings");
    await page.getByRole("button", { name: "Reset to blank" }).click();
    await page.waitForURL(/\/quote-to-cash\/accounts$/);
    await expect(page.getByTestId("accounts-empty")).toBeVisible();
    await page.goto("/quote-to-cash/orders");
    await expect(page.getByText(/No orders yet/)).toBeVisible();
    await expect(page.getByRole("link", { name: /^ORD-000[2-9]$/ })).toHaveCount(0);
  });

  test("left nav is keyboard navigable and marks the current page", async ({ page }) => {
    await page.goto("/quote-to-cash/orders");
    const nav = page.getByRole("navigation", { name: "Quote-to-Cash" });
    await expect(nav.getByRole("link", { name: "Orders" })).toHaveAttribute("aria-current", "page");
    await nav.getByRole("link", { name: "Catalog" }).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/catalog$/);
  });
});
