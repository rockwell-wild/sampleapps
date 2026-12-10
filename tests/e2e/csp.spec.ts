import { expect, test, type Page } from "@playwright/test";
import { ownVisitor } from "./visitor";

ownVisitor(test);

/**
 * The Content-Security-Policy is enforced (not report-only) on every route, and the app still works under
 * it: no violation is raised by the browser while pages load and the main features are used.
 */

/** Records every violation the browser reports for this page, including ones from later navigations. */
async function watchViolations(page: Page) {
  const found: string[] = [];
  await page.addInitScript(() => {
    (window as unknown as { __csp: string[] }).__csp = [];
    document.addEventListener("securitypolicyviolation", (e) => {
      (window as unknown as { __csp: string[] }).__csp.push(
        `${e.violatedDirective} blocked ${e.blockedURI || "inline"} at ${e.sourceFile}:${e.lineNumber}`,
      );
    });
  });
  page.on("console", (m) => {
    if (/content security policy|violates the following/i.test(m.text())) found.push(m.text());
  });
  return {
    all: async () => [
      ...found,
      ...(await page
        .evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? [])
        .catch(() => [])),
    ],
  };
}

const PAGES = [
  "/",
  "/tour",
  "/family-tree",
  "/quote-to-cash",
  "/quote-to-cash/accounts",
  "/quote-to-cash/orders",
  "/quote-to-cash/catalog",
  "/quote-to-cash/contracts",
  "/quote-to-cash/assets",
  "/quote-to-cash/amendments",
  "/quote-to-cash/tasks",
  "/quote-to-cash/obligations",
  "/quote-to-cash/bin",
  "/quote-to-cash/settings",
  "/quote-to-cash/join",
  "/quote-to-cash/reports",
  "/quote-to-cash/admin",
  "/quote-to-cash/admin/access",
  "/quote-to-cash/admin/navigation",
  "/quote-to-cash/admin/objects",
  "/quote-to-cash/admin/workflows",
  "/quote-to-cash/obligations/flows",
  "/quote-to-cash/evals",
  "/quote-to-cash/evals/write-up",
  "/quote-to-cash/evals/scenarios/messy_thread-01",
  "/quote-to-cash/evals/traces/mock/messy_thread-01",
  "/quote-to-cash/runs/run_00000000",
  "/api-panel",
  "/this-page-does-not-exist",
];

test.describe("enforced on every route", () => {
  for (const path of PAGES) {
    test(`${path}`, async ({ page }) => {
      const violations = await watchViolations(page);
      const res = await page.goto(path);
      const h = res!.headers();
      expect(h["content-security-policy"], "an enforced policy").toBeTruthy();
      expect(h["content-security-policy-report-only"]).toBeUndefined();
      await page.waitForLoadState("networkidle");
      expect(await violations.all()).toEqual([]);
    });
  }

  // Review finding P3-2: paths next to the app's own (unknown subpaths, a suffix, other letter case,
  // the bare /api) are 404s or redirects, and each must still carry exactly one enforced policy.
  const ODD_PATHS = [
    "/no-such-page",
    "/family-tree/x",
    "/family-treeX",
    "/FAMILY-TREE",
    "/quote-to-cashX",
    "/Quote-To-Cash",
    "/quote-to-cash/no-such-page",
    "/quote-to-cash/opengraph-image",
    "/api-panel/x",
    "/api-panelX",
    "/API-PANEL",
    "/api",
    "/API/v1/session",
    "/api/v1/no-such-endpoint",
  ];
  test("every route, and odd paths next to the app's own, carry exactly one policy", async ({
    request,
  }) => {
    for (const path of [...PAGES, ...ODD_PATHS]) {
      const res = await request.get(path, { maxRedirects: 0 });
      const policies = res
        .headersArray()
        .filter((h) => h.name.toLowerCase() === "content-security-policy")
        .flatMap((h) => h.value.split(/,(?=\s*default-src)/));
      expect(policies.length, `${path} (${res.status()})`).toBe(1);
      expect(policies[0], path).toMatch(/default-src '(self|none)'/);
      expect(policies[0], path).toContain("frame-ancestors 'none'");
    }
  });

  // Review finding P3-4: violations on the app and static pages are reported to the app's own endpoint.
  test("app and static pages name the report endpoint, and it takes a report without a session", async ({
    request,
  }) => {
    for (const path of ["/", "/tour", "/quote-to-cash/orders", "/api-panel"]) {
      const h = (await request.get(path)).headers();
      expect(h["content-security-policy"], path).toContain("report-uri /api/csp-report");
      expect(h["content-security-policy"], path).toContain("report-to csp");
      expect(h["reporting-endpoints"], path).toBe('csp="/api/csp-report"');
    }
    const res = await request.post("/api/csp-report", {
      headers: { "content-type": "application/csp-report" },
      data: JSON.stringify({
        "csp-report": {
          "document-uri": "http://127.0.0.1/quote-to-cash",
          "effective-directive": "img-src",
          "blocked-uri": "https://tracker.example/p.gif",
          disposition: "enforce",
        },
      }),
    });
    expect(res.status()).toBe(204);
    expect(res.headers()["set-cookie"]).toBeUndefined();
  });

  test("API responses carry a policy too", async ({ request }) => {
    const res = await request.get("/api/v1/session");
    expect(res.headers()["content-security-policy"]).toContain("default-src 'none'");
    expect(res.headers()["content-security-policy-report-only"]).toBeUndefined();
  });

  test("every policy: own origin only, and no 'unsafe-inline' for scripts on the app pages", async ({
    request,
  }) => {
    for (const path of PAGES) {
      const csp = (await request.get(path)).headers()["content-security-policy"]!;
      expect(csp, path).toContain("default-src 'self'");
      expect(csp, path).toContain("frame-ancestors 'none'");
      const scripts = /script-src ([^;]*)/.exec(csp)![1]!;
      if (path.startsWith("/quote-to-cash") || path === "/api-panel") {
        expect(scripts, path).toMatch(/'nonce-[A-Za-z0-9+/=]+'/);
        expect(scripts, path).not.toContain("'unsafe-inline'");
      }
    }
  });

  test("the nonce is fresh on every request and Next puts it on its own scripts", async ({
    request,
  }) => {
    const nonceOf = (csp: string) => /'nonce-([^']+)'/.exec(csp)![1]!;
    const a = await request.get("/quote-to-cash/catalog");
    const b = await request.get("/quote-to-cash/catalog");
    const na = nonceOf(a.headers()["content-security-policy"]!);
    expect(na).not.toBe(nonceOf(b.headers()["content-security-policy"]!));
    expect(await a.text()).toContain(`nonce="${na}"`);
  });
});

test.describe("the app still works under it", () => {
  test("the assistant opens and answers (lazy chunk and streaming)", async ({ page }) => {
    const violations = await watchViolations(page);
    await page.goto("/quote-to-cash/catalog");
    await page.getByTestId("chat-toggle").click();
    await page.getByLabel("Message the assistant").fill("What can you do?");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByTestId("chat-assistant")).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Send" })).toBeVisible({ timeout: 15_000 });
    expect(await violations.all()).toEqual([]);
  });

  test("the 3D configurator loads its lazy three.js chunk and renders", async ({ page }) => {
    const violations = await watchViolations(page);
    await page.goto("/quote-to-cash/catalog/altis-desk");
    await expect(page.getByTestId("desk-viewer")).toHaveAttribute("data-mode", "3d");
    await expect(page.getByTestId("desk-canvas").locator("canvas")).toBeVisible();
    expect(await violations.all()).toEqual([]);
  });

  test("the API panel docks, and the pop-out page renders under its own policy", async ({
    page,
    context,
  }) => {
    const violations = await watchViolations(page);
    await page.goto("/quote-to-cash/accounts");
    await expect(page.getByRole("button", { name: /api calls/i }).first()).toBeVisible();
    const popup = await context.newPage();
    const popupViolations = await watchViolations(popup);
    const res = await popup.goto("/api-panel");
    expect(res!.headers()["content-security-policy"]).toContain("'nonce-");
    await popup.waitForLoadState("networkidle");
    expect(await popupViolations.all()).toEqual([]);
    expect(await violations.all()).toEqual([]);
  });

  test("the theme chosen in settings is applied before first paint (the hashed inline script runs)", async ({
    page,
  }) => {
    const violations = await watchViolations(page);
    await page.addInitScript(() =>
      localStorage.setItem("q2c:settings", JSON.stringify({ theme: "dark" })),
    );
    await page.goto("/quote-to-cash/accounts");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    expect(await violations.all()).toEqual([]);
  });

  test("the landing page still runs its scripts under the static policy", async ({ page }) => {
    const violations = await watchViolations(page);
    await page.addInitScript(() =>
      localStorage.setItem("q2c:settings", JSON.stringify({ theme: "dark" })),
    );
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    expect(await violations.all()).toEqual([]);
  });
});
