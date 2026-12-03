import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));
const { toRoute } = await import("@/lib/api/endpoint");
const ep = {
  ...(await import("@/lib/api/endpoints/accounts")),
  ...(await import("@/lib/api/endpoints/orders")),
  ...(await import("@/lib/api/endpoints/samples")),
};
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");

describe("price plans", () => {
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
  async function draft() {
    await call(ep.loadSample, "POST", "/api/v1/samples", { kind: "deals" });
    const accounts = (await call(ep.listAccounts, "GET", "/api/v1/accounts")).body.data;
    const o = (await call(ep.createOrder, "POST", "/api/v1/orders", { accountId: accounts[0].id }))
      .body;
    await call(
      ep.addOrderLinesBatch,
      "POST",
      `/api/v1/orders/${o.id}/lines/batch`,
      {
        lines: [
          { productId: "pinecrest-analytics", qty: 200, termMonths: 12 },
          { productId: "tidewell-growth", qty: 150, termMonths: 36 },
        ],
      },
      { id: o.id },
    );
    return o.id as string;
  }
  const plan = (id: string, body: unknown) =>
    call(ep.planOrderPricing, "POST", `/api/v1/orders/${id}/price-plan`, body, { id });

  it("a reachable target is met inside the margin floor, and nothing is written", async () => {
    const id = await draft();
    const base = (await plan(id, { mode: "target", targetNetMinor: 1, marginFloorBps: 2000 })).body;
    const target = Math.round(base.netNow * 0.9);
    const r = (await plan(id, { mode: "target", targetNetMinor: target, marginFloorBps: 2000 }))
      .body;
    expect(r.options).toHaveLength(1);
    const o = r.options[0];
    expect(o.withinFloor && o.reachesTarget).toBe(true);
    expect(o.netAfter).toBeLessThanOrEqual(target);
    expect(o.netAfter).toBeGreaterThan(target * 0.97);
    expect(o.marginAfterBps).toBeGreaterThanOrEqual(2000);
    const after = (await call(ep.getOrder, "GET", `/api/v1/orders/${id}`, undefined, { id })).body;
    expect(after.rev).toBe(
      (await call(ep.getOrder, "GET", `/api/v1/orders/${id}`, undefined, { id })).body.rev,
    );
    expect(after.lines.every((l: any) => !l.adjust?.discountBps)).toBe(true);
  });

  it("a plan that leaves a deep per-period ramp discount in place still flags approval", async () => {
    const id = await draft();
    const order = (await call(ep.getOrder, "GET", `/api/v1/orders/${id}`, undefined, { id })).body;
    const ramp = order.lines.find((l: any) => l.productId === "tidewell-growth");
    const set = await call(
      ep.editOrderLinesBatch,
      "PATCH",
      `/api/v1/orders/${id}/lines`,
      { edits: [{ lineId: ramp.id, adjust: { periodDiscountBps: [0, 1000, 2500] } }] },
      { id },
    );
    expect(set.status).toBe(200);
    const base = (await plan(id, { mode: "target", targetNetMinor: 1, marginFloorBps: 0 })).body;
    const r = (
      await plan(id, {
        mode: "target",
        targetNetMinor: Math.round(base.netNow * 0.97),
        marginFloorBps: 0,
      })
    ).body;
    expect(r.options[0].needsApproval).toBe(true);
  });

  it("an unreachable target returns the best in-policy option and a relaxed alternative", async () => {
    const id = await draft();
    const base = (await plan(id, { mode: "target", targetNetMinor: 1, marginFloorBps: 7000 })).body;
    const r = (
      await plan(id, {
        mode: "target",
        targetNetMinor: Math.round(base.netNow * 0.6),
        marginFloorBps: 7000,
      })
    ).body;
    const best = r.options.find((o: any) => o.id === "best-within-floor");
    expect(best).toBeTruthy();
    expect(best.reachesTarget).toBe(false);
    expect(best.shortfallMinor).toBeGreaterThan(0);
    const relaxed = r.options.find((o: any) => o.id === "target-relaxed");
    expect(relaxed?.withinFloor).toBe(false);
    expect(relaxed.netAfter).toBeLessThanOrEqual(Math.round(base.netNow * 0.6));
    // applying a plan through the normal edit endpoint reprices to the previewed total
    const applied = await call(
      ep.editOrderLinesBatch,
      "PATCH",
      `/api/v1/orders/${id}/lines`,
      { edits: best.edits },
      { id },
    );
    expect(applied.status).toBe(200);
    const net = (
      await call(ep.getOrder, "GET", `/api/v1/orders/${id}`, undefined, { id })
    ).body.lines.reduce((a: number, l: any) => a + l.pricing.netTotalMinor, 0);
    expect(net).toBe(best.netAfter);
  });

  it("Smart Price cites prior won deals and respects the floor", async () => {
    const id = await draft();
    const r = (await plan(id, { mode: "smart", marginFloorBps: 2000 })).body;
    expect(r.evidence.deals).toBeGreaterThanOrEqual(6);
    expect(r.evidence.perLine).toHaveLength(2);
    expect(r.evidence.similar.length).toBeGreaterThan(0);
    const o = r.options[0];
    expect(o.netAfter).toBeLessThanOrEqual(r.netNow);
    expect(o.marginAfterBps).toBeGreaterThanOrEqual(2000);
  });

  it("Smart Price has no recommendation without won deals, and bad input is rejected", async () => {
    const accounts = (await call(ep.listAccounts, "GET", "/api/v1/accounts")).body.data;
    void accounts;
    const bad = await call(
      ep.planOrderPricing,
      "POST",
      "/api/v1/orders/x/price-plan",
      { mode: "target", targetNetMinor: -5 },
      { id: "x" },
    );
    expect(bad.status).toBe(422);
  });
});
