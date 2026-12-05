import { expect, test } from "@playwright/test";

const PAGES = [
  { path: "/", title: "Sample Apps" },
  { path: "/tour", title: "Guided tour" },
  { path: "/quote-to-cash", title: "Quote-to-Cash" },
  { path: "/family-tree", title: "Family Tree Builder" },
];

test.describe("share images", () => {
  for (const p of [
    "/opengraph-image",
    "/quote-to-cash/opengraph-image",
    "/family-tree/opengraph-image",
  ]) {
    test(`${p} is a PNG`, async ({ request }) => {
      // The image URL in the page carries a content hash; the bare route works too.
      const res = await request.get(p);
      expect(res.status()).toBe(200);
      expect(res.headers()["content-type"]).toBe("image/png");
      const body = await res.body();
      expect([...body.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      expect(body.length).toBeGreaterThan(5_000);
      expect(res.headers()["set-cookie"], "link-preview bots get no session").toBeUndefined();
    });
  }

  test("the image URLs in each page's head resolve to those PNGs", async ({ page, request }) => {
    const seen = new Set<string>();
    for (const { path } of PAGES) {
      await page.goto(path);
      const og = await page.locator('meta[property="og:image"]').getAttribute("content");
      expect(og, path).toMatch(/\/opengraph-image/);
      seen.add(new URL(og!).pathname);
      // metadataBase is the production host (or localhost:3000 here), so fetch the path on the test server.
      const res = await request.get(new URL(og!).pathname + new URL(og!).search);
      expect(res.status(), path).toBe(200);
      expect(res.headers()["content-type"]).toBe("image/png");
    }
    // The landing page, the tour and each app have their own card.
    expect([...seen].sort()).toEqual(
      [
        "/family-tree/opengraph-image",
        "/opengraph-image",
        "/quote-to-cash/opengraph-image",
        "/tour/opengraph-image",
      ].sort(),
    );
  });
});

test.describe("share metadata", () => {
  for (const { path, title } of PAGES) {
    test(`${path} has Open Graph and Twitter tags`, async ({ page }) => {
      await page.goto(path);
      const meta = (sel: string) => page.locator(sel).getAttribute("content");
      expect(await meta('meta[property="og:title"]')).toContain(title);
      expect(await meta('meta[property="og:description"]')).toBeTruthy();
      expect(await meta('meta[property="og:type"]')).toBe("website");
      expect(await meta('meta[property="og:site_name"]')).toBe("Sample Apps");
      expect(await meta('meta[property="og:url"]')).toMatch(/^https?:\/\/[^/]+/);
      expect(await meta('meta[property="og:image:width"]')).toBe("1200");
      expect(await meta('meta[name="twitter:card"]')).toBe("summary_large_image");
      expect(await meta('meta[name="twitter:title"]')).toContain(title);
      expect(await meta('meta[name="twitter:image"]')).toMatch(/\/opengraph-image/);
      expect(await page.locator('link[rel="canonical"]').getAttribute("href")).toMatch(
        /^https?:\/\//,
      );
    });
  }
});

test.describe("robots and sitemap", () => {
  test("robots.txt disallows the API and points at the sitemap", async ({ request }) => {
    const res = await request.get("/robots.txt");
    expect(res.status()).toBe(200);
    const text = await res.text();
    expect(text).toContain("User-Agent: *");
    expect(text).toContain("Allow: /");
    expect(text).toContain("Disallow: /api/");
    expect(text).toMatch(/Sitemap: https?:\/\/[^\s]+\/sitemap\.xml/);
  });

  test("sitemap.xml lists the public pages", async ({ request }) => {
    const res = await request.get("/sitemap.xml");
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("xml");
    const xml = await res.text();
    for (const p of ["/tour", "/quote-to-cash", "/family-tree"])
      expect(xml).toContain(`${p}</loc>`);
    expect(xml).not.toContain("/api");
  });
});

test.describe("page titles and canonical URLs", () => {
  const head = async (page: import("@playwright/test").Page, path: string) => {
    await page.goto(path);
    const attr = (sel: string, a: string) => page.locator(sel).first().getAttribute(a);
    const canonical = await attr('link[rel="canonical"]', "href");
    return {
      title: await page.title(),
      description: await attr('meta[name="description"]', "content"),
      canonical: canonical ? new URL(canonical).pathname : null,
      ogUrl: new URL((await attr('meta[property="og:url"]', "content"))!).pathname,
    };
  };

  test("every Quote-to-Cash page keeps the app and site name in its title", async ({ page }) => {
    const titles: Record<string, string> = {
      "/quote-to-cash": "Overview | Quote-to-Cash | Sample Apps",
      "/quote-to-cash/orders": "Orders | Quote-to-Cash | Sample Apps",
      "/quote-to-cash/orders/ord_aaaaaaaa": "Order | Quote-to-Cash | Sample Apps",
      "/quote-to-cash/orders/ord_aaaaaaaa/sheet": "Pricing sheet | Quote-to-Cash | Sample Apps",
      "/quote-to-cash/contracts": "Contracts | Quote-to-Cash | Sample Apps",
      "/quote-to-cash/admin/access": "Profiles and permission sets | Quote-to-Cash | Sample Apps",
      "/quote-to-cash/catalog": "Catalog | Quote-to-Cash | Sample Apps",
      "/quote-to-cash/catalog/fernvale-platform": "Fernvale Platform | Quote-to-Cash | Sample Apps",
    };
    for (const [path, title] of Object.entries(titles))
      expect((await head(page, path)).title, path).toBe(title);
  });

  test("list pages describe themselves; session pages point their canonical at the app", async ({
    page,
  }) => {
    const app = await head(page, "/quote-to-cash");
    for (const path of [
      "/quote-to-cash/orders",
      "/quote-to-cash/contracts",
      "/quote-to-cash/assets",
    ]) {
      const h = await head(page, path);
      expect(h.description, path).toBeTruthy();
      expect(h.description, path).not.toBe(app.description);
      // Their content only exists inside the visitor's session, so links land on the app entry page.
      expect(h.canonical, path).toBe("/quote-to-cash");
      expect(h.ogUrl, path).toBe("/quote-to-cash");
    }
  });

  test("the catalog is public, so it keeps its own canonical URL", async ({ page }) => {
    for (const path of ["/quote-to-cash/catalog", "/quote-to-cash/catalog/fernvale-platform"]) {
      const h = await head(page, path);
      expect(h.canonical, path).toBe(path);
      expect(h.ogUrl, path).toBe(path);
    }
  });

  test("the API panel keeps the site name and its own URL", async ({ page }) => {
    const h = await head(page, "/api-panel");
    await expect(page.getByRole("main", { name: "API calls" })).toBeVisible();
    expect(await page.title()).toBe("API calls | Sample Apps");
    expect(h.canonical).toBe("/api-panel");
  });
});
