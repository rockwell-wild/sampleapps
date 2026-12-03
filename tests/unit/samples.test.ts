import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));
const { toRoute } = await import("@/lib/api/endpoint");
const ep = {
  ...(await import("@/lib/api/endpoints/accounts")),
  ...(await import("@/lib/api/endpoints/orders")),
  ...(await import("@/lib/api/endpoints/notes")),
  ...(await import("@/lib/api/endpoints/samples")),
  ...(await import("@/lib/api/endpoints/orders")),
  ...(await import("@/lib/api/endpoints/tasks")),
  ...(await import("@/lib/api/endpoints/search")),
};
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");

describe("sample data", () => {
  let cookie = "";
  beforeEach(async () => {
    cookie = `sid=${await signSessionId(newSessionId(), "s".repeat(40))}`;
  });
  async function call(
    endpoint: Parameters<typeof toRoute>[0],
    method: string,
    url: string,
    body?: unknown,
    params: Record<string, string> = {},
  ) {
    __resetMemoryLimiter();
    const res = await toRoute(endpoint)(
      new Request(`http://localhost${url}`, {
        method,
        headers: { cookie, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      { params: Promise.resolve(params) },
    );
    return { status: res.status, body: (await res.json()) as any };
  }
  it("loads a multi-currency portfolio with signed contracts, assets, a note, a task and a renewal", async () => {
    const r = await call(ep.loadSample, "POST", "/api/v1/samples", { kind: "portfolio" });
    expect(r.status).toBe(201);
    expect(r.body.accountIds).toHaveLength(4);
    const orders = (await call(ep.listOrders, "GET", "/api/v1/orders")).body.data;
    expect(orders.map((o: any) => o.currency).sort()).toEqual(["EUR", "GBP", "JPY", "USD"]);
    const signed = orders.filter((o: any) => o.status === "active");
    expect(signed).toHaveLength(3);
    // JPY has no minor units: every amount is a whole number of yen and prices exactly
    const jp = orders.find((o: any) => o.currency === "JPY");
    expect(jp.lines.every((l: any) => Number.isInteger(l.pricing.netTotalMinor))).toBe(true);
    const tasks = (await call(ep.listTasks, "GET", "/api/v1/tasks")).body.data;
    expect(tasks.some((t: any) => t.source === "manual" && t.title.includes("renewal"))).toBe(true);
    expect(tasks.some((t: any) => t.source === "auto" && /renew/i.test(t.title))).toBe(true);
    const found = await call(ep.searchEndpoint, "GET", "/api/v1/search?q=Asahigaoka");
    expect(found.body.data.some((x: any) => x.kind === "account")).toBe(true);
  });

  it("loads a 240 line order once and refuses a second load", async () => {
    const r = await call(ep.loadSample, "POST", "/api/v1/samples", { kind: "large-order" });
    expect(r.status).toBe(201);
    const o = (
      await call(ep.getOrder, "GET", `/api/v1/orders/${r.body.orderIds[0]}`, undefined, {
        id: r.body.orderIds[0],
      })
    ).body;
    expect(o.lines).toHaveLength(240);
    expect(JSON.stringify(o).length).toBeLessThan(600_000);
    expect(
      (await call(ep.loadSample, "POST", "/api/v1/samples", { kind: "large-order" })).status,
    ).toBe(409);
  });

  it("validates the kind", async () => {
    expect((await call(ep.loadSample, "POST", "/api/v1/samples", { kind: "nope" })).status).toBe(
      422,
    );
  });
});
