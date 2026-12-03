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

  describe("batch operations", () => {
    const batchAdd = (oid: string, lines: unknown[]) =>
      call(
        ep.addOrderLinesBatch,
        "POST",
        `/api/v1/orders/${oid}/lines/batch`,
        { lines },
        { id: oid },
      );
    const batchEdit = (oid: string, edits: unknown[]) =>
      call(ep.editOrderLinesBatch, "PATCH", `/api/v1/orders/${oid}/lines`, { edits }, { id: oid });
    const batchRemove = (oid: string, lineIds: string[]) =>
      call(
        ep.removeOrderLinesBatch,
        "POST",
        `/api/v1/orders/${oid}/lines/remove`,
        { lineIds },
        { id: oid },
      );
    const fresh = async () => {
      const a = (await call(ep.createAccount, "POST", "/api/v1/accounts", {})).body;
      return (await call(ep.createOrder, "POST", "/api/v1/orders", { accountId: a.id })).body;
    };

    it("adds many lines at once and returns only the new ones", async () => {
      const o = await fresh();
      const r = await batchAdd(o.id, [
        { productId: "pinecrest-analytics", qty: 10, termMonths: 12 },
        { productId: "gateway-hub", qty: 2, termMonths: 0 },
      ]);
      expect(r.status).toBe(201);
      expect(r.body.added).toHaveLength(2);
      expect(r.body.added[0].pricing.evaluation).toBeUndefined();
      const got = await call(ep.getOrder, "GET", `/api/v1/orders/${o.id}`, undefined, { id: o.id });
      expect(got.body.lines).toHaveLength(2);
    });

    it("is all or nothing and names the bad rows", async () => {
      const o = await fresh();
      const r = await batchAdd(o.id, [
        { productId: "pinecrest-analytics", qty: 10, termMonths: 12 },
        { productId: "pinecrest-analytics", qty: 100000, termMonths: 12 },
        { productId: "pinecrest-analytics", qty: 10, termMonths: 7 },
      ]);
      expect(r.status).toBe(422);
      expect(r.body.error.details.errors.map((e: any) => e.row)).toEqual([2, 3]);
      const got = await call(ep.getOrder, "GET", `/api/v1/orders/${o.id}`, undefined, { id: o.id });
      expect(got.body.lines).toHaveLength(0);
    });

    it("edits quantity, term and deal terms for many lines and clears adjustments with null", async () => {
      const o = await fresh();
      const added = (
        await batchAdd(o.id, [
          { productId: "pinecrest-analytics", qty: 10, termMonths: 12 },
          { productId: "pinecrest-analytics", qty: 20, termMonths: 12 },
        ])
      ).body.added;
      const r = await batchEdit(o.id, [
        { lineId: added[0].id, qty: 50, adjust: { discountBps: 500 } },
        { lineId: added[1].id, termMonths: 24 },
      ]);
      expect(r.status).toBe(200);
      const [a, b] = r.body.updated;
      expect(a.qty).toBe(50);
      expect(a.adjust).toEqual({ discountBps: 500 });
      expect(b.termMonths).toBe(24);
      const cleared = await batchEdit(o.id, [{ lineId: added[0].id, adjust: null }]);
      expect(cleared.body.updated[0].adjust).toBeUndefined();
    });

    it("rejects the whole edit batch when one line is invalid or unknown", async () => {
      const o = await fresh();
      const added = (
        await batchAdd(o.id, [{ productId: "pinecrest-analytics", qty: 10, termMonths: 12 }])
      ).body.added;
      const r = await batchEdit(o.id, [
        { lineId: added[0].id, qty: 99 },
        { lineId: "ln_zzzzzzzz", qty: 5 },
      ]);
      expect(r.status).toBe(422);
      const got = await call(ep.getOrder, "GET", `/api/v1/orders/${o.id}`, undefined, { id: o.id });
      expect(got.body.lines[0].qty).toBe(10);
    });

    it("removes lines in bulk and enforces the per-order cap", async () => {
      const o = await fresh();
      const rows = Array.from({ length: 100 }, () => ({
        productId: "pinecrest-analytics",
        qty: 5,
        termMonths: 12,
      }));
      for (let i = 0; i < 3; i++) expect((await batchAdd(o.id, rows)).status).toBe(201);
      expect((await batchAdd(o.id, [rows[0]])).status).toBe(409);
      const got = await call(ep.getOrder, "GET", `/api/v1/orders/${o.id}`, undefined, { id: o.id });
      const ids = got.body.lines.slice(0, 120).map((l: any) => l.id);
      const r = await batchRemove(o.id, ids);
      expect(r.body.removed).toBe(120);
    });
  });
});
