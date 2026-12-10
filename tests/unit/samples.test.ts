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
  ...(await import("@/lib/api/endpoints/contracts")),
  ...(await import("@/lib/api/endpoints/amendments")),
  ...(await import("@/lib/api/endpoints/assets")),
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
    const jpId = orders.find((o: any) => o.currency === "JPY").id;
    const jp = (await call(ep.getOrder, "GET", `/api/v1/orders/${jpId}`, undefined, { id: jpId }))
      .body;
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

  it("loads closed-won deals with discounts, waiting contracts and amendments, once", async () => {
    const r = await call(ep.loadSample, "POST", "/api/v1/samples", { kind: "deals" });
    expect(r.status).toBe(201);
    const orders = (await call(ep.listOrders, "GET", "/api/v1/orders")).body.data;
    const won = await Promise.all(
      orders
        .filter((o: any) => o.status === "active")
        .map(
          async (o: any) =>
            (await call(ep.getOrder, "GET", `/api/v1/orders/${o.id}`, undefined, { id: o.id }))
              .body,
        ),
    );
    expect(won).toHaveLength(6);
    // discounts are recorded on the won lines and grow with deal size
    const pinecrest = won
      .flatMap((o: any) => o.lines)
      .filter((l: any) => l.productId === "pinecrest-analytics")
      .sort((a: any, b: any) => a.qty - b.qty);
    expect(pinecrest.every((l: any) => l.adjust?.discountBps > 0)).toBe(true);
    expect(pinecrest[0].adjust.discountBps).toBeLessThan(pinecrest.at(-1).adjust.discountBps);

    const contracts = (await call(ep.listContracts, "GET", "/api/v1/contracts")).body.data;
    const status = (s: string) =>
      contracts.filter((c: any) => c.kind === "master" && c.status === s);
    expect(status("active")).toHaveLength(6);
    expect(status("in_review")).toHaveLength(1);
    expect(status("approved")).toHaveLength(1);
    expect(
      contracts.filter((c: any) => c.kind === "amendment" && c.status === "active"),
    ).toHaveLength(2);

    const amds = (await call(ep.listAmendments, "GET", "/api/v1/amendments")).body.data;
    expect(amds.filter((a: any) => a.status === "active")).toHaveLength(2);
    expect(amds.filter((a: any) => a.status === "draft")).toHaveLength(1);

    // the pipeline deal above 20% has its approval recorded
    const pipeline = orders.find((o: any) => o.status === "draft" && o.approvals?.length);
    expect(pipeline.approvals.at(-1).action).toBe("approved");

    expect((await call(ep.loadSample, "POST", "/api/v1/samples", { kind: "deals" })).status).toBe(
      409,
    );
  });

  it("loads every example together within the record limit", async () => {
    for (const kind of ["portfolio", "deals", "large-order"])
      expect((await call(ep.loadSample, "POST", "/api/v1/samples", { kind })).status).toBe(201);
  });

  it("validates the kind", async () => {
    expect((await call(ep.loadSample, "POST", "/api/v1/samples", { kind: "nope" })).status).toBe(
      422,
    );
  });
});
