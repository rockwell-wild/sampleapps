import { expect, test } from "@playwright/test";

/**
 * Against the real server: route precedence (static route files win over the `/api/[...path]`
 * catch-all) and the JSON error shape for unknown paths and unsupported methods.
 */

test("an unknown API path is a JSON 404, and real routes still win over the catch-all", async ({
  request,
}) => {
  for (const url of ["/api/v1/nope", "/api/v1/orders/ord_aaaaaaaa/nope", "/api/nope"]) {
    const res = await request.get(url);
    expect(res.status(), url).toBe(404);
    expect(res.headers()["content-type"]).toMatch(/^application\/json/);
    expect(res.headers()["content-security-policy"]).toContain("default-src 'none'");
    const body = await res.json();
    expect(body.error.code).toBe("not_found");
    expect(body.error.requestId).toBeTruthy();
  }

  const list = await request.get("/api/v1/orders");
  expect(list.status()).toBe(200);
  expect(Array.isArray((await list.json()).data)).toBe(true);
});

test("an unsupported method is a JSON 405 with Allow; OPTIONS lists the same methods", async ({
  request,
}) => {
  const cases = [
    { url: "/api/v1/orders", method: "PUT", allow: "GET, HEAD, POST, OPTIONS" },
    { url: "/api/v1/session", method: "DELETE", allow: "GET, HEAD, OPTIONS" },
    { url: "/api/chat", method: "GET", allow: "POST, OPTIONS" },
  ];
  for (const c of cases) {
    const res = await request.fetch(c.url, { method: c.method });
    expect(res.status(), `${c.method} ${c.url}`).toBe(405);
    expect(res.headers()["allow"]).toBe(c.allow);
    const body = await res.json();
    expect(body.error.code).toBe("method_not_allowed");
    expect(body.error.message).toContain(c.allow);

    const opts = await request.fetch(c.url, { method: "OPTIONS" });
    expect(opts.status()).toBe(204);
    expect(opts.headers()["allow"]).toBe(c.allow);
  }
});
