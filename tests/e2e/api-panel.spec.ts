import AxeBuilder from "./axe";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

async function axe(page: Page) {
  const r = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`),
  ).toEqual([]);
}

const tab = (p: Page) => p.getByTestId("api-panel-tab");
const panel = (p: Page) => p.getByTestId("api-panel");
const events = (p: Page) => p.getByTestId("api-event");

async function openPanel(page: Page) {
  await tab(page).click();
  await expect(panel(page)).toBeVisible();
}

/** Visit the catalog (one UI call) and open the panel. */
async function withCalls(page: Page) {
  await page.goto("/quote-to-cash/catalog");
  await expect(page.getByRole("list", { name: "Products" }).getByRole("listitem")).toHaveCount(17);
  await openPanel(page);
}

/** Feed an event from "another window": exactly what the pop-out protocol and (in M7) the chat stream do. */
async function inject(page: Page, event: Record<string, unknown>) {
  await page.evaluate((e) => {
    const ch = new BroadcastChannel("q2c-api-log");
    ch.postMessage({ t: "event", event: e });
    ch.close();
  }, event);
}

const chatbotEvent = (over: Record<string, unknown> = {}) => ({
  id: "chat-req-1",
  at: Date.now(),
  method: "POST",
  path: "/api/v1/contracts/ctr_x/suggestions",
  status: 201,
  latencyMs: 42,
  serverMs: 7,
  source: "chatbot",
  request: { find: "thirty", replace: "sixty" },
  response: { ok: true },
  ...over,
});

test.describe("API call panel", () => {
  test("starts minimized as a bottom tab that counts calls, then opens", async ({ page }) => {
    await page.goto("/quote-to-cash/catalog");
    await expect(tab(page)).toBeVisible();
    await expect(panel(page)).toHaveCount(0);
    await expect
      .poll(async () => Number(await page.getByTestId("api-tab-count").textContent()))
      .toBeGreaterThan(0);
    await tab(page).click();
    await expect(panel(page)).toBeVisible();
    await expect(page.getByRole("button", { name: "Minimize API panel" })).toBeVisible();
    await page.getByRole("button", { name: "Minimize API panel" }).click();
    await expect(panel(page)).toHaveCount(0);
    await expect(tab(page)).toBeVisible();
  });

  test("links the OpenAPI description, which is served and describes the API", async ({
    page,
    request,
  }) => {
    await withCalls(page);
    const link = panel(page).getByTestId("api-openapi");
    await expect(link).toHaveAttribute("href", "/openapi.json");
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAccessibleName("OpenAPI description (opens in a new tab)");
    const res = await request.get("/openapi.json");
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("application/json");
    expect(res.headers()["content-security-policy"]).toContain("default-src 'self'");
    const spec = await res.json();
    expect(spec.openapi).toBe("3.1.0");
    expect(spec.paths["/api/v1/orders/{id}"].get.operationId).toBe("orders.get");
  });

  test("logs every UI call with method, path, status, latency, source and request id", async ({
    page,
  }) => {
    await withCalls(page);
    const row = events(page).filter({ hasText: "/api/v1/catalog/products" }).first();
    await expect(row).toContainText("GET");
    await expect(row).toContainText(/\d+ ms/);
    await expect(row).toContainText("UI");
    await expect(row.getByText(/^200/)).toBeVisible({ timeout: 15_000 });
    await row.getByRole("button").click();
    const detail = row.getByTestId("api-event-detail");
    await expect(detail.getByTestId("api-request-id")).toHaveText(/^[0-9a-f-]{36}$/); // correlates with the server's x-request-id
    await expect(detail.getByTestId("api-server-ms")).toHaveText(/^\d+(\.\d+)? ms$/);
    await expect(detail).toContainText("Response");
    // newest first: a new call appears at the top
    await page.getByLabel("Search products").fill("rebate");
    await expect(events(page).first()).toContainText("query=rebate");
  });

  test("request and response JSON are syntax highlighted", async ({ page }) => {
    await page.goto("/quote-to-cash/account");
    await expect(page.getByLabel("Company name")).not.toHaveValue("");
    await openPanel(page);
    await page.getByLabel("Company name").fill("Highlight Test Ltd");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Account saved.")).toBeVisible();
    const row = events(page).filter({ hasText: "PATCH" }).first();
    await row.getByRole("button").click();
    const detail = row.getByTestId("api-event-detail");
    const req = detail.getByRole("region", { name: "Request body" });
    await expect(req.locator('[data-token="key"]').first()).toBeVisible();
    await expect(req).toContainText("Highlight Test Ltd");
    await expect(
      req.locator('[data-token="string"]', { hasText: "Highlight Test Ltd" }),
    ).toBeVisible();
    await expect(req.locator('[data-token="number"]').first()).toBeVisible(); // rev
    const resp = detail.getByRole("region", { name: "Response body" });
    await expect(resp.locator('[data-token="key"]').first()).toBeVisible();
    // tokens have distinct colours
    const key = await req
      .locator('[data-token="key"]')
      .first()
      .evaluate((e) => getComputedStyle(e).color);
    const str = await req
      .locator('[data-token="string"]')
      .first()
      .evaluate((e) => getComputedStyle(e).color);
    expect(key).not.toBe(str);
    await axe(page);
  });

  test("Copy as cURL puts a runnable command on the clipboard (placeholder cookie, quoted body)", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/quote-to-cash/account");
    await expect(page.getByLabel("Company name")).not.toHaveValue("");
    await openPanel(page);
    await page.getByLabel("Company name").fill("O'Brien Works");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Account saved.")).toBeVisible();
    const row = events(page).filter({ hasText: "PATCH" }).first();
    await row.getByRole("button").click();
    await row.getByRole("button", { name: "Copy as cURL" }).click();
    await expect(page.getByTestId("api-toast")).toHaveText("Copied cURL command");
    const text = await page.evaluate(() => navigator.clipboard.readText());
    expect(text).toContain("curl -X PATCH 'http://");
    expect(text).toContain("/api/v1/accounts/acc_");
    expect(text).toContain("-H 'content-type: application/json'");
    // A production build names the cookie with the `__Host-` prefix.
    expect(text).toContain("cookie: __Host-sid=<your session cookie>");
    expect(text).toContain(`O'\\''Brien Works`); // single quote safely escaped
  });

  test("filters by source (UI vs chatbot), status and path; clear empties the log", async ({
    page,
  }) => {
    await withCalls(page);
    await inject(page, chatbotEvent());
    await inject(
      page,
      chatbotEvent({
        id: "chat-req-2",
        at: Date.now() + 1,
        method: "GET",
        path: "/api/v1/orders/ord_nope",
        status: 404,
        response: { error: { code: "not_found" } },
      }),
    );
    await expect(events(page).filter({ hasText: "Chatbot" })).toHaveCount(2);

    await page.getByLabel("Source").selectOption("chatbot");
    await expect(events(page)).toHaveCount(2);
    await expect(events(page).first()).toHaveAttribute("data-source", "chatbot");
    await page.getByLabel("Status").selectOption("4xx");
    await expect(events(page)).toHaveCount(1);
    await expect(events(page).first()).toContainText("/api/v1/orders/ord_nope");
    await expect(events(page).first().getByText("Client error")).toBeAttached(); // status is conveyed in words too
    await page.getByLabel("Status").selectOption("all");
    await page.getByLabel("Source").selectOption("ui");
    await expect(events(page).filter({ hasText: "Chatbot" })).toHaveCount(0);
    await page.getByLabel("Source").selectOption("all");
    await page.getByLabel("Filter by method or path").fill("suggestions");
    await expect(events(page)).toHaveCount(1);
    await expect(page.getByTestId("api-count")).toContainText("1 of");
    await page.getByLabel("Filter by method or path").fill("zzz-none");
    await expect(page.getByText("No calls match the filters.")).toBeVisible();
    await page.getByLabel("Filter by method or path").fill("");

    await page.getByRole("button", { name: "Clear" }).click();
    await expect(events(page)).toHaveCount(0);
    await expect(page.getByText(/No calls yet/)).toBeVisible();
  });

  test("a failed call is logged with its error status", async ({ page }) => {
    await page.goto("/quote-to-cash/orders/ord_zzzzzzzz");
    await openPanel(page);
    const row = events(page).filter({ hasText: "/api/v1/orders/ord_zzzzzzzz" }).first();
    await expect(row).toHaveAttribute("data-status", "404");
    await row.getByRole("button").click();
    await expect(row.getByRole("region", { name: "Response body" })).toContainText("not_found");
    await page.getByLabel("Status").selectOption("4xx");
    await expect(events(page)).toHaveCount(1);
  });

  test("docks to the bottom or the right, and the page content is never covered", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await withCalls(page);
    await expect(panel(page)).toHaveAttribute("data-dock", "bottom");
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const mainBottom = async () =>
      (await page.locator("main#main").boundingBox())!.y +
      (await page.locator("main#main").boundingBox())!.height;
    const panelTop = (await panel(page).boundingBox())!.y;
    expect(await mainBottom()).toBeLessThanOrEqual(panelTop + 1); // content ends above the panel

    await page.getByRole("button", { name: "Dock to the right" }).click();
    await expect(panel(page)).toHaveAttribute("data-dock", "right");
    const box = (await panel(page).boundingBox())!;
    expect(box.x + box.width).toBeGreaterThan(1270);
    expect(box.height).toBeGreaterThan(700);
    const mainRight =
      (await page.locator("main#main").boundingBox())!.x +
      (await page.locator("main#main").boundingBox())!.width;
    expect(mainRight).toBeLessThanOrEqual(box.x + 1);

    // dock and size are remembered
    await page.reload();
    await tab(page).click();
    await expect(panel(page)).toHaveAttribute("data-dock", "right");
  });

  test("resize by keyboard and by dragging, within limits", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await withCalls(page);
    const handle = page.getByRole("separator", { name: "Resize API panel" });
    await expect(handle).toHaveAttribute("aria-orientation", "horizontal");
    const h0 = Number(await handle.getAttribute("aria-valuenow"));
    await handle.focus();
    await page.keyboard.press("ArrowUp");
    await expect(handle).toHaveAttribute("aria-valuenow", String(h0 + 24));
    await page.keyboard.press("Shift+ArrowUp");
    await expect(handle).toHaveAttribute("aria-valuenow", String(h0 + 24 + 96));
    await page.keyboard.press("ArrowDown");
    await expect(handle).toHaveAttribute("aria-valuenow", String(h0 + 96));
    await page.keyboard.press("Home");
    await expect(handle).toHaveAttribute("aria-valuenow", "160");
    await page.keyboard.press("End");
    await expect(handle).toHaveAttribute("aria-valuenow", "560"); // 70% of 800
    expect((await panel(page).boundingBox())!.height).toBe(560);

    // drag: pointer at y=500 means a 300px panel
    const hb = (await handle.boundingBox())!;
    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await page.mouse.down();
    await page.mouse.move(hb.x + hb.width / 2, 500, { steps: 5 });
    await page.mouse.up();
    await expect(handle).toHaveAttribute("aria-valuenow", "300");
    await axe(page);
  });

  test("popping out opens a separate window that mirrors history and streams live", async ({
    page,
    context,
  }) => {
    await withCalls(page);
    const before = await events(page).count();
    const [popup] = await Promise.all([
      context.waitForEvent("page"),
      page.getByRole("button", { name: "Pop out" }).click(),
    ]);
    await popup.waitForLoadState();
    expect(popup.url()).toContain("/api-panel");

    // history arrives as a snapshot
    await expect(popup.getByTestId("api-event")).toHaveCount(before);
    // main window collapses to a "popped" tab
    await expect(page.getByTestId("api-popped-tab")).toContainText("open in another window");
    await expect(panel(page)).toHaveCount(0);

    // live: a new call in the main window shows up in the pop-out
    await page.getByLabel("Search products").fill("desk");
    await expect(popup.getByTestId("api-event").first()).toContainText("query=desk");
    // chatbot-sourced events streamed to the main window reach it too
    await inject(
      page,
      chatbotEvent({ id: "from-chat", path: "/api/v1/contracts/ctr_y/suggestions" }),
    );
    await expect(popup.getByTestId("api-event").first()).toContainText("/suggestions");

    // clear in the pop-out clears the main window as well
    await popup.getByRole("button", { name: "Clear" }).click();
    await expect(popup.getByTestId("api-event")).toHaveCount(0);

    // closing the pop-out restores the docked panel
    await popup.close();
    await expect(page.getByTestId("api-popped-tab")).toHaveCount(0, { timeout: 5000 });
    await expect(panel(page)).toBeVisible(); // restored exactly as it was: open and docked
    await axe(page);
  });

  test("the pop-out window itself passes axe", async ({ page, context }) => {
    await withCalls(page);
    const [popup] = await Promise.all([
      context.waitForEvent("page"),
      page.getByRole("button", { name: "Pop out" }).click(),
    ]);
    await expect(popup.getByTestId("api-event").first()).toBeVisible();
    await popup.getByTestId("api-event").first().getByRole("button").click();
    await axe(popup);
  });

  test("Float on top is offered only where Document Picture-in-Picture exists, and works through it", async ({
    page,
    context,
  }) => {
    // no support: no button
    await page.addInitScript(() => {
      delete (window as unknown as { documentPictureInPicture?: unknown }).documentPictureInPicture;
    });
    await withCalls(page);
    await expect(page.getByRole("button", { name: "Float on top" })).toHaveCount(0);

    // with a (stubbed) Document PiP API, the panel renders inside the floating window
    const page2 = await context.newPage();
    await page2.addInitScript(() => {
      (window as unknown as { documentPictureInPicture: unknown }).documentPictureInPicture = {
        requestWindow: async () =>
          window.open("about:blank", "pip-stub", "popup,width=460,height=560"),
      };
    });
    await page2.goto("/quote-to-cash/catalog");
    await expect(page2.getByRole("list", { name: "Products" }).getByRole("listitem")).toHaveCount(
      17,
    );
    await page2.getByTestId("api-panel-tab").click();
    const [pip] = await Promise.all([
      page2.waitForEvent("popup"),
      page2.getByRole("button", { name: "Float on top" }).click(),
    ]);
    await expect(pip.getByRole("heading", { name: /API calls/ })).toBeVisible();
    await expect(pip.getByTestId("api-event").first()).toBeVisible();
    await expect(page2.getByTestId("api-popped-tab")).toContainText("floating");
    // new calls appear live in the floating window (same JS context, same store)
    await page2.getByLabel("Search products").fill("hub");
    await expect(pip.getByTestId("api-event").first()).toContainText("query=hub");
    await page2.getByRole("button", { name: "Bring back" }).click();
    await expect(page2.getByTestId("api-panel")).toBeVisible();
  });

  test("pop-up blocked: the panel stays docked and says why", async ({ page }) => {
    await page.addInitScript(() => {
      window.open = () => null;
    });
    await withCalls(page);
    await page.getByRole("button", { name: "Pop out" }).click();
    await expect(page.getByText(/blocked the pop-up/)).toBeVisible();
    await expect(panel(page)).toBeVisible();
  });

  test("accessible in light and dark mode, and operable by keyboard", async ({ page }) => {
    await withCalls(page);
    await inject(page, chatbotEvent());
    // The channel delivers asynchronously: wait until the injected event is the newest row before
    // focusing, or Enter opens whichever row was first a moment earlier.
    await expect(events(page).first()).toContainText("Chatbot");
    await events(page).first().getByRole("button").focus();
    await page.keyboard.press("Enter");
    await expect(events(page).first().getByTestId("api-event-detail")).toBeVisible();
    await axe(page);
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" }); // no colour transitions mid-scan
    await axe(page);
    await page.keyboard.press("Enter"); // collapses
    await expect(events(page).first().getByTestId("api-event-detail")).toHaveCount(0);
  });

  test("the panel is only in Quote-to-Cash: not on the landing page or Family Tree", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByTestId("api-panel-tab")).toHaveCount(0);
    await page.goto("/family-tree");
    await expect(page.getByTestId("api-panel-tab")).toHaveCount(0);
  });
});

test("events from another tab of the same browser appear (same-origin channel)", async ({
  context,
}: {
  context: BrowserContext;
}) => {
  const a = await context.newPage();
  const b = await context.newPage();
  await a.goto("/quote-to-cash/catalog");
  await b.goto("/quote-to-cash/catalog");
  await expect(a.getByRole("list", { name: "Products" }).getByRole("listitem")).toHaveCount(17);
  await b.getByLabel("Search products").fill("zzunique");
  await a.getByTestId("api-panel-tab").click();
  await b.getByLabel("Search products").fill("zzunique2");
  await expect(a.getByTestId("api-event").filter({ hasText: "zzunique2" })).toHaveCount(1);
});
