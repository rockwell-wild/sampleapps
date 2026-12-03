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

describe("warming a session ahead of its first API call", () => {
  it("seeds once, and later requests find it loaded", async () => {
    const { warmSession } = await import("@/lib/seed/warm");
    const sid = newSessionId();
    await Promise.all([warmSession(sid), warmSession(sid)]);
    const c = `sid=${await signSessionId(sid, "s".repeat(40))}`;
    __resetMemoryLimiter();
    const res = await toRoute(ep.listAccounts)(
      new Request("http://localhost/api/v1/accounts", { headers: { cookie: c } }),
      { params: Promise.resolve({}) },
    );
    const body = (await res.json()) as any;
    // the same as a session that was seeded by its first request
    const other = `sid=${await signSessionId(newSessionId(), "s".repeat(40))}`;
    __resetMemoryLimiter();
    const plain = (await (
      await toRoute(ep.listAccounts)(
        new Request("http://localhost/api/v1/accounts", { headers: { cookie: other } }),
        { params: Promise.resolve({}) },
      )
    ).json()) as any;
    expect(body.data.length).toBe(plain.data.length);
    expect(body.data.length).toBeGreaterThan(0);
  });
});
