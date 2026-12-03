import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));
const { toRoute } = await import("@/lib/api/endpoint");
const ep = {
  ...(await import("@/lib/api/endpoints/accounts")),
  ...(await import("@/lib/api/endpoints/orders")),
  ...(await import("@/lib/api/endpoints/notes")),
  ...(await import("@/lib/api/endpoints/pricing")),
  ...(await import("@/lib/api/endpoints/orders")),
};
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");

describe("order line pricing", () => {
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
  async function lineOrder() {
    const a = (await call(ep.createAccount, "POST", "/api/v1/accounts", {})).body;
    const o = (await call(ep.createOrder, "POST", "/api/v1/orders", { accountId: a.id })).body;
    const added = await call(
      ep.addOrderLine,
      "POST",
      `/api/v1/orders/${o.id}/lines`,
      { productId: "pinecrest-analytics", qty: 120, termMonths: 12 },
      { id: o.id },
    );
    return { o, line: added.body.lines[0] };
  }
  const patch = (oid: string, lid: string, body: unknown) =>
    call(ep.adjustOrderLine, "PATCH", `/api/v1/orders/${oid}/lines/${lid}`, body, {
      id: oid,
      lineId: lid,
    });

  it("reprices a line with a discount, keeps the change on the line, and can clear it", async () => {
    const { o, line } = await lineOrder();
    const r = await patch(o.id, line.id, { discountBps: 1000, discountReason: "Renewal save" });
    expect(r.status).toBe(200);
    const l = r.body.lines[0];
    expect(l.pricing.netTotalMinor).toBeLessThan(line.pricing.netTotalMinor);
    expect(l.adjust).toEqual({ discountBps: 1000, discountReason: "Renewal save" });
    const cleared = await patch(o.id, line.id, {});
    expect(cleared.body.lines[0].pricing.netTotalMinor).toBe(line.pricing.netTotalMinor);
    expect(cleared.body.lines[0].adjust).toBeUndefined();
  });

  it("validates input and refuses unknown lines", async () => {
    const { o, line } = await lineOrder();
    expect((await patch(o.id, line.id, { discountBps: 4001 })).status).toBe(422);
    expect((await patch(o.id, line.id, { discountBps: -1 })).status).toBe(422);
    expect((await patch(o.id, line.id, { bogus: 1 })).status).toBe(422);
    expect((await patch(o.id, "ln_zzzzzzzz", { discountBps: 100 })).status).toBe(404);
    expect((await patch(o.id, line.id, { rampBps: [5000, 7500] })).status).toBe(422);
  });

  it("quotes with adjustments for the live preview", async () => {
    const r = await call(ep.quoteLine, "POST", "/api/v1/pricing/quote", {
      productId: "pinecrest-analytics",
      qty: 120,
      termMonths: 12,
      adjust: { discountBps: 500 },
    });
    expect(r.status).toBe(200);
    expect(r.body.steps.some((s: any) => s.id === "discount")).toBe(true);
  });
});
