import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));
vi.stubEnv("DEMO_PRELOAD", "1");
const { toRoute } = await import("@/lib/api/endpoint");
const ep = {
  ...(await import("@/lib/api/endpoints/accounts")),
  ...(await import("@/lib/api/endpoints/orders")),
  ...(await import("@/lib/api/endpoints/session")),
  ...(await import("@/lib/api/endpoints/samples")),
};
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");

describe("session preload", () => {
  let cookie = "";
  beforeEach(async () => {
    cookie = `sid=${await signSessionId(newSessionId(), "s".repeat(40))}`;
  });
  async function call(
    endpoint: Parameters<typeof toRoute>[0],
    method: string,
    url: string,
    body?: unknown,
  ) {
    __resetMemoryLimiter();
    const res = await toRoute(endpoint)(
      new Request(`http://localhost${url}`, {
        method,
        headers: { cookie, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      { params: Promise.resolve({}) },
    );
    return { status: res.status, body: (await res.json()) as any };
  }

  it("a new session starts loaded, and concurrent first requests seed it once", async () => {
    __resetMemoryLimiter();
    const [a, b] = await Promise.all([
      call(ep.listAccounts, "GET", "/api/v1/accounts"),
      call(ep.listOrders, "GET", "/api/v1/orders"),
    ]);
    expect(a.status).toBe(200);
    expect(a.body.data.length).toBeGreaterThanOrEqual(8);
    const names = a.body.data.map((x: any) => x.name);
    expect(new Set(names).size).toBe(names.length);
    expect(b.body.data.some((o: any) => o.contractId)).toBe(true);
    const again = await call(ep.listAccounts, "GET", "/api/v1/accounts");
    expect(again.body.data).toHaveLength(a.body.data.length);
  });

  it("reset leaves the session blank and it stays blank", async () => {
    await call(ep.listAccounts, "GET", "/api/v1/accounts");
    expect((await call(ep.resetSession, "POST", "/api/v1/session/reset")).status).toBe(200);
    expect((await call(ep.listAccounts, "GET", "/api/v1/accounts")).body.data).toHaveLength(0);
    expect((await call(ep.listOrders, "GET", "/api/v1/orders")).body.data).toHaveLength(0);
    // the examples can still be loaded on purpose
    expect((await call(ep.loadSample, "POST", "/api/v1/samples", { kind: "deals" })).status).toBe(
      201,
    );
  });
});

describe("loading the example data is capped per IP", () => {
  /** The first API call of a brand-new session, from `ip`. */
  async function firstCall(ip: string) {
    const c = `sid=${await signSessionId(newSessionId(), "s".repeat(40))}`;
    const res = await toRoute(ep.listAccounts)(
      new Request("http://localhost/api/v1/accounts", {
        headers: { cookie: c, "x-real-ip": ip },
      }),
      { params: Promise.resolve({}) },
    );
    return { status: res.status, rows: ((await res.json()) as any).data.length as number };
  }

  it("the first 20 sessions from an IP start loaded, later ones start empty, other IPs are unaffected", async () => {
    __resetMemoryLimiter();
    for (let n = 0; n < 20; n++) {
      const r = await firstCall("192.0.2.10");
      expect(r.status).toBe(200);
      expect(r.rows, `session ${n + 1}`).toBeGreaterThan(0);
    }
    // a session that already carries a cookie (minted by a page view) is counted all the same
    const over = await firstCall("192.0.2.10");
    expect(over).toEqual({ status: 200, rows: 0 });
    expect((await firstCall("198.51.100.20")).rows).toBeGreaterThan(0);
  });

  it("a session over the cap stays usable and can load the examples on purpose", async () => {
    __resetMemoryLimiter();
    for (let n = 0; n < 20; n++) await firstCall("192.0.2.11");
    const c = `sid=${await signSessionId(newSessionId(), "s".repeat(40))}`;
    const req = (url: string, method = "GET", body?: unknown) =>
      new Request(`http://localhost${url}`, {
        method,
        headers: { cookie: c, "x-real-ip": "192.0.2.11", "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    const first = await toRoute(ep.listAccounts)(req("/api/v1/accounts"), {
      params: Promise.resolve({}),
    });
    expect(((await first.json()) as any).data).toHaveLength(0);
    const loaded = await toRoute(ep.loadSample)(req("/api/v1/samples", "POST", { kind: "deals" }), {
      params: Promise.resolve({}),
    });
    expect(loaded.status).toBe(201);
  });
});

describe("a page view does not touch the store", () => {
  it("the proxy mints the cookies and nothing else", async () => {
    const src = readFileSync(path.resolve(__dirname, "../../proxy.ts"), "utf8");
    expect(src).not.toMatch(/@\/lib\/(seed|store|data)\b/);
    expect(src).not.toMatch(/\bafter\(/);
    const { NextRequest } = await import("next/server");
    const { proxy } = await import("@/proxy");
    const res = await proxy(new NextRequest("http://localhost/quote-to-cash"));
    expect(res.headers.get("set-cookie")).toMatch(/sid=/);
  });
});
