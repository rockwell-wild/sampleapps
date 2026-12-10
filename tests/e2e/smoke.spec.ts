import AxeBuilder from "./axe";
import { expect, test } from "@playwright/test";

test("landing page renders cards, disclaimer, and passes axe", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Sample apps" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Open Quote-to-Cash/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Open Family Tree Builder/ })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Why I built this" })).toBeVisible();
  await expect(page.getByText(/not a copy of any product/i)).toBeVisible();
  await expect(
    page.getByText("Sample app with fictional data. Not affiliated with any employer or vendor."),
  ).toBeVisible();
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations).toEqual([]);
});

test("skip link is first in tab order and works", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to main content" })).toBeFocused();
});

test("app cards navigate", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: /Open Quote-to-Cash/ }).click();
  await expect(page).toHaveURL(/\/quote-to-cash$/);
  await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
});

test("session cookie is minted for quote-to-cash and the API, never for family-tree", async ({
  browser,
}) => {
  const ctxFt = await browser.newContext();
  const pFt = await ctxFt.newPage();
  await pFt.goto("/family-tree");
  expect(await ctxFt.cookies()).toEqual([]);
  await ctxFt.close();

  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto("/quote-to-cash");
  // A production build names both cookies with the `__Host-` prefix: Secure, whole site, this host only.
  const cookies = await ctx.cookies();
  for (const name of ["__Host-sid", "__Host-did"]) {
    const cookie = cookies.find((c) => c.name === name);
    expect(cookie, name).toBeDefined();
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.secure).toBe(true);
    expect(cookie?.path).toBe("/");
    expect(cookie?.sameSite).toBe("Lax");
  }
  expect(cookies.find((c) => c.name === "sid" || c.name === "did")).toBeUndefined();
  const res = await page.request.get("/api/v1/session");
  expect(res.status()).toBe(200);
  expect(res.headers()["x-request-id"]).toBeTruthy();
  await ctx.close();
});

test("client-supplied x-sid-new header cannot choose the session id", async ({ request }) => {
  const forged = "A".repeat(22);
  const res = await request.get("/api/v1/session", { headers: { "x-sid-new": forged } });
  expect(res.status()).toBe(200);
  const setCookie = res.headers()["set-cookie"] ?? "";
  expect(setCookie).not.toContain(forged);
});

test("API requires a request-size limit and returns JSON errors", async ({ request }) => {
  const res = await request.post("/api/v1/session/reset", { data: { big: "x".repeat(70_000) } });
  expect([413, 422]).toContain(res.status());
  expect(res.headers()["content-type"]).toContain("application/json");
});

test("baseline security headers are sent on pages and API routes", async ({ request }) => {
  for (const path of ["/", "/quote-to-cash/account", "/api/v1/session"]) {
    const h = (await request.get(path)).headers();
    expect(h["x-content-type-options"], path).toBe("nosniff");
    expect(h["x-frame-options"], path).toBe("DENY");
    expect(h["permissions-policy"], path).toContain("camera=()");
    expect(h["referrer-policy"], path).toBe("strict-origin-when-cross-origin");
    expect(h["strict-transport-security"], path).toBe("max-age=63072000; includeSubDomains");
    expect(h["cross-origin-opener-policy"], path).toBe("same-origin");
  }
  // API responses cannot be loaded by another site; pages and images stay embeddable as before.
  expect((await request.get("/api/v1/session")).headers()["cross-origin-resource-policy"]).toBe(
    "same-origin",
  );
  expect((await request.get("/")).headers()["cross-origin-resource-policy"]).toBeUndefined();
  // The Family Tree keeps its stricter policy.
  expect((await request.get("/family-tree")).headers()["referrer-policy"]).toBe("no-referrer");
});

test("each app's About drawer opens with why it exists", async ({ page }) => {
  await page.goto("/quote-to-cash");
  await page.getByRole("button", { name: "About this app" }).click();
  const dlg = page.getByRole("dialog", { name: "About Quote-to-Cash" });
  await expect(dlg.getByRole("heading", { name: "Why this exists" })).toBeVisible();
  await expect(dlg).toContainText("ten years");
  await page.goto("/family-tree");
  await page.getByRole("button", { name: "About this app" }).click();
  const fam = page.getByRole("dialog", { name: "About Family Tree Builder" });
  await expect(fam).toContainText("personal side project");
});
