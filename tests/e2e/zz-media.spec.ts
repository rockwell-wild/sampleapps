import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

/**
 * Not a test: regenerates the README media. Skipped unless CAPTURE_MEDIA=1. Run `npm run media`.
 * Screenshots go to docs/media; numbered frames go to docs/media/.frames, which the script turns into a GIF (no video recorder needed).
 */
test.skip(!process.env.CAPTURE_MEDIA, "media capture only");
const OUT = path.join(process.cwd(), "docs", "media");
test.use({
  viewport: { width: 1100, height: 700 },
  video: "off",
});

let frame = 0;
/** Waits for the page to settle, then saves one frame of the walkthrough. */
async function pause(page: Page, ms = 900) {
  await page.waitForTimeout(ms);
  await page.screenshot({
    path: path.join(OUT, ".frames", `f${String(frame++).padStart(3, "0")}.png`),
  });
}

test("golden path walkthrough and stills", async ({ page }) => {
  fs.rmSync(path.join(OUT, ".frames"), { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT, ".frames"), { recursive: true });
  test.setTimeout(180_000);
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  await pause(page);
  await page.getByRole("button", { name: "Start an order" }).click();
  await expect(page.getByTestId("proposal-empty")).toBeVisible();
  await pause(page);
  const orderId = /ord_[a-z0-9]{8}/.exec(page.url())![0];
  await page.getByTestId("proposal-empty").getByRole("link", { name: "Choose products" }).click();
  await page.goto(`/quote-to-cash/catalog/altis-desk?order=${orderId}`);
  await expect(page.getByTestId("desk-canvas").locator("canvas")).toBeVisible();
  await page
    .getByTestId("builds")
    .getByRole("button", { name: /Studio/ })
    .click();
  await pause(page, 2600);
  await page.getByRole("button", { name: "Light off" }).click();
  await pause(page, 1400);
  await page.getByRole("button", { name: "Light on" }).click();
  await pause(page, 1800);
  await page.getByTestId("scene-picker").getByRole("button", { name: "Home office" }).click();
  await pause(page, 1800);
  const bundle = page.getByTestId("workspace-bundle");
  await bundle.scrollIntoViewIfNeeded();
  await bundle.getByRole("checkbox", { name: /Chair/ }).check();
  await bundle.getByRole("checkbox", { name: /Desk Mat/ }).check();
  await pause(page, 1200);
  await page.getByTestId("desk-viewer").scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(OUT, "desk-office.png") });
  await bundle.getByRole("button", { name: /Add desk and 2 items to cart/ }).click();
  await expect(page.getByTestId("bundle-added")).toBeVisible();
  await pause(page);
  await page.getByTestId("order-rail").getByRole("link", { name: "Go to cart" }).click();
  await expect(page.getByText("Added 3 lines from the catalog to the cart.")).toBeVisible();
  await expect(page.getByTestId("sheet-cart")).toHaveCount(0);
  await page.getByRole("link", { name: "Back to order" }).click();
  await expect(page.getByTestId("deal-health")).toBeVisible();
  await pause(page);
  await page.getByTestId("deal-health").getByLabel("Discount on every line").fill("1500");
  await pause(page, 1500);
  await page.getByTestId("deal-health").scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(OUT, "deal-health.png") });
  await page.getByTestId("deal-health").getByLabel("Discount on every line").fill("0");
  await page.getByRole("link", { name: "Customer view" }).click();
  await expect(page.getByTestId("proposal")).toBeVisible();
  await pause(page, 1800);
  await page.screenshot({ path: path.join(OUT, "customer-view.png") });
  await page.goBack();
  const sync = page.getByTestId("sync-panel");
  await sync.scrollIntoViewIfNeeded();
  await sync.getByRole("button", { name: "Show payloads" }).click();
  await pause(page, 1500);
  await page.screenshot({ path: path.join(OUT, "crm-sync.png") });
  await sync.getByRole("button", { name: "Send to demo inbox" }).click();
  await pause(page, 1200);
  await page.getByRole("button", { name: "Finalize order" }).click();
  await page.getByRole("button", { name: "Generate contract" }).click();
  await expect(page).toHaveURL(/\/contracts\/ctr_/);
  await pause(page, 2000);
});

/** Needs a server with example data preloaded (DEMO_PRELOAD on); capture-media.sh starts one. */
test("overview, reports and admin stills", async ({ page }) => {
  test.skip(process.env.MEDIA_PRELOADED !== "1", "needs the preloaded server");
  test.setTimeout(120_000);
  await page.goto("/quote-to-cash");
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Open pipeline" })).toBeVisible();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(OUT, "overview.png") });

  await page.goto("/quote-to-cash/reports/std_stages");
  await expect(page.getByText(/records, as of/)).toBeVisible();
  await page.waitForTimeout(1200);
  await page.screenshot({ path: path.join(OUT, "report-builder.png") });

  await page.goto("/quote-to-cash/admin/workflows");
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(OUT, "admin-workflows.png") });

  await page.request.post("/api/v1/access/permission-sets", {
    data: {
      name: "Can export",
      description: "Lets a rep download all data.",
      permissions: ["data:export"],
    },
  });
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.goto("/quote-to-cash/admin/access");
  await expect(page.getByTestId("people")).toBeVisible();
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(OUT, "access.png") });

  // As a rep: the owner column, My orders, and the Run as banner.
  await page.request.put("/api/v1/access", { data: { user: "u_rep1", sets: [] } });
  await page.setViewportSize({ width: 1100, height: 860 });
  await page.goto("/quote-to-cash/orders");
  await expect(page.getByTestId("orders-table")).toBeVisible();
  await page.getByTestId("mine-toggle").click();
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(OUT, "my-orders.png") });
  await page.request.put("/api/v1/access", { data: { user: "u_admin", sets: [] } });

  // The pricing sheet with a bundle group and the desk's options open under it.
  const accounts = await (await page.request.get("/api/v1/accounts")).json();
  const order = await (
    await page.request.post("/api/v1/orders", { data: { accountId: accounts.data[0].id } })
  ).json();
  await page.request.post(`/api/v1/orders/${order.id}/lines/batch`, {
    data: {
      lines: [
        { productId: "altis-desk", qty: 4, termMonths: 0, group: "Workspace bundle" },
        { productId: "altis-chair", qty: 4, termMonths: 0, group: "Workspace bundle" },
        { productId: "altis-desk-mat", qty: 4, termMonths: 0, group: "Workspace bundle" },
        { productId: "tidewell-growth", qty: 200, termMonths: 36 },
      ],
    },
  });
  await page.setViewportSize({ width: 1200, height: 1000 });
  await page.goto(`/quote-to-cash/orders/${order.id}/sheet`);
  await expect(page.getByTestId("group-header")).toBeVisible();
  await page.getByTestId("line-options-toggle").first().click();
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(OUT, "pricing-sheet.png") });

  // Devices: the join code and QR another device scans.
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.goto("/quote-to-cash/settings");
  await page.getByRole("button", { name: "Share with another device" }).click();
  const devices = page.getByTestId("devices-card");
  await expect(devices.getByTestId("join-code-value")).toBeVisible();
  await page.waitForTimeout(600);
  // the floating API calls button would sit on top of the card
  await page.getByRole("button", { name: /API calls/ }).evaluate((el) => {
    el.style.display = "none";
  });
  await page.getByRole("region", { name: "Devices" }).screenshot({
    path: path.join(OUT, "devices.png"),
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/quote-to-cash");
  await expect(page.getByRole("region", { name: "Open pipeline" })).toBeVisible();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(OUT, "overview-mobile.png") });
});
