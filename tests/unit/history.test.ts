import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));
const { toRoute } = await import("@/lib/api/endpoint");
const ep = {
  ...(await import("@/lib/api/endpoints/accounts")),
  ...(await import("@/lib/api/endpoints/orders")),
};
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");
const { appendHistory, MAX_HISTORY } = await import("@/lib/history");

describe("field history", () => {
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

  it("records account field changes with old and new values, and nothing for a no-op", async () => {
    const a = (await call(ep.createAccount, "POST", "/api/v1/accounts", {})).body;
    expect(a.history ?? []).toHaveLength(0);
    const patched = await call(
      ep.patchAccount,
      "PATCH",
      `/api/v1/accounts/${a.id}`,
      { name: "Renamed Co", address: { city: "Zzyzx Test City" }, paymentTerms: "Net 60" },
      { id: a.id },
    );
    const h = patched.body.history as any[];
    const names = h.map((x) => x.field);
    expect(names).toContain("Company name");
    expect(names).toContain("City");
    const rename = h.find((x) => x.field === "Company name");
    expect(rename).toMatchObject({ from: a.name, to: "Renamed Co", by: "You" });
    const same = await call(
      ep.patchAccount,
      "PATCH",
      `/api/v1/accounts/${a.id}`,
      { name: "Renamed Co" },
      { id: a.id },
    );
    expect(same.body.history).toHaveLength(h.length);
  });

  it("records order line changes, and summarizes bulk edits as one entry", async () => {
    const a = (await call(ep.createAccount, "POST", "/api/v1/accounts", {})).body;
    const o = (await call(ep.createOrder, "POST", "/api/v1/orders", { accountId: a.id })).body;
    const added = await call(
      ep.addOrderLine,
      "POST",
      `/api/v1/orders/${o.id}/lines`,
      { productId: "pinecrest-analytics", qty: 120, termMonths: 12 },
      { id: o.id },
    );
    expect(added.body.history.at(-1)).toMatchObject({ field: "Line added" });
    const lineId = added.body.lines[0].id;
    const adj = await call(
      ep.adjustOrderLine,
      "PATCH",
      `/api/v1/orders/${o.id}/lines/${lineId}`,
      { discountBps: 1500, discountReason: "Competitive" },
      { id: o.id, lineId },
    );
    const d = adj.body.history.find((x: any) => x.field.endsWith("Discount"));
    expect(d).toMatchObject({ from: null, to: "15%" });
    expect(d.field).toContain("Pinecrest Analytics Seat");

    // 8 lines discounted at once: one summary entry, not eight
    const batch = await call(
      ep.addOrderLinesBatch,
      "POST",
      `/api/v1/orders/${o.id}/lines/batch`,
      {
        lines: Array.from({ length: 8 }, () => ({
          productId: "gateway-hub",
          qty: 1,
          termMonths: 0,
        })),
      },
      { id: o.id },
    );
    expect(batch.status).toBe(201);
    const ids = (
      await call(ep.getOrder, "GET", `/api/v1/orders/${o.id}`, undefined, { id: o.id })
    ).body.lines
      .filter((l: any) => l.productId === "gateway-hub")
      .map((l: any) => l.id);
    const edit = await call(
      ep.editOrderLinesBatch,
      "PATCH",
      `/api/v1/orders/${o.id}/lines`,
      { edits: ids.map((lineId: string) => ({ lineId, adjust: { discountBps: 1000 } })) },
      { id: o.id },
    );
    expect(edit.status).toBe(200);
    const full = (await call(ep.getOrder, "GET", `/api/v1/orders/${o.id}`, undefined, { id: o.id }))
      .body;
    const summary = full.history.filter((x: any) => x.field === "Discount (8 lines)");
    expect(summary).toHaveLength(1);
    expect(summary[0]).toMatchObject({ to: "10%" });
  });

  it("keeps only the newest entries", () => {
    const mk = (i: number) => ({
      at: String(i),
      field: "f",
      from: null,
      to: String(i),
      by: "You" as const,
    });
    const out = appendHistory(
      Array.from({ length: MAX_HISTORY }, (_, i) => mk(i)),
      [mk(1000)],
    );
    expect(out).toHaveLength(MAX_HISTORY);
    expect(out.at(-1)!.to).toBe("1000");
    expect(out[0]!.to).toBe("1");
  });
});
