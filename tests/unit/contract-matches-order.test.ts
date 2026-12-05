import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A contract always shows its order's deal (review finding P0-2, P1-5): no line can be added to or
 * removed from an order once a contract was generated from it, signing refuses when the order moved
 * anyway, and restoring a contract from the bin refuses when the order moved on while it was there.
 */

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));

const { toRoute } = await import("@/lib/api/endpoint");
const ep = {
  ...(await import("@/lib/api/endpoints/accounts")),
  ...(await import("@/lib/api/endpoints/orders")),
  ...(await import("@/lib/api/endpoints/contracts")),
  ...(await import("@/lib/api/endpoints/assets")),
  ...(await import("@/lib/api/endpoints/bin")),
};
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");
const { parseDoc } = await import("@/lib/editor/changes");
const { hashDocument } = await import("@/lib/hash");
const { getStore } = await import("@/lib/store");
const { getRecord, putRecord } = await import("@/lib/data/records");
const { isOrderOpen } = await import("@/lib/orders/lock");

let sid = "";
let cookie = "";
beforeEach(async () => {
  __resetMemoryLimiter();
  sid = newSessionId();
  cookie = `sid=${await signSessionId(sid, "s".repeat(40))}`;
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

const SMALL = { productId: "pinecrest-analytics", qty: 10, termMonths: 12 };
const BIG = { productId: "pinecrest-analytics", qty: 5000, termMonths: 36 };

const addLine = (orderId: string, line: unknown) =>
  call(ep.addOrderLine, "POST", `/api/v1/orders/${orderId}/lines`, line, { id: orderId });
const removeLine = (orderId: string, lineId: string) =>
  call(ep.removeOrderLine, "DELETE", `/api/v1/orders/${orderId}/lines/${lineId}`, undefined, {
    id: orderId,
    lineId,
  });
const getOrder = async (id: string) =>
  (await call(ep.getOrder, "GET", `/api/v1/orders/${id}`, undefined, { id })).body;
const tr = (id: string, to: string) =>
  call(ep.transitionContract, "POST", `/api/v1/contracts/${id}/transition`, { to }, { id });
const generate = (orderId: string) =>
  call(ep.createContract, "POST", "/api/v1/contracts", { orderId });
async function sign(c: any) {
  const documentHash = await hashDocument(parseDoc(c.doc).toJSON());
  return call(
    ep.signContractEndpoint,
    "POST",
    `/api/v1/contracts/${c.id}/sign`,
    { typedName: "Pat Example", consent: true, documentHash },
    { id: c.id },
  );
}
const binContract = (id: string) =>
  call(ep.deleteContractEndpoint, "DELETE", `/api/v1/contracts/${id}`, undefined, { id });
const restore = (id: string) =>
  call(ep.binRestore, "POST", `/api/v1/bin/contract/${id}/restore`, undefined, {
    kind: "contract",
    id,
  });
const assetCount = async () =>
  (await call(ep.listAssets, "GET", "/api/v1/assets")).body.data.length;

async function approvedDeal() {
  const account = (await call(ep.createAccount, "POST", "/api/v1/accounts", {})).body;
  const order = (await call(ep.createOrder, "POST", "/api/v1/orders", { accountId: account.id }))
    .body;
  await addLine(order.id, SMALL);
  const c = (await generate(order.id)).body;
  await tr(c.id, "in_review");
  const approved = (await tr(c.id, "approved")).body;
  return { order: await getOrder(order.id), contract: approved };
}

describe("an order with a contract cannot change", () => {
  it("refuses adding and removing a line once a contract was generated", async () => {
    const { order, contract } = await approvedDeal();
    expect(contract.status).toBe("approved");
    expect(contract.orderRev).toBe(order.rev);

    const add = await addLine(order.id, BIG);
    expect(add.status).toBe(409);
    expect(add.body.error.code).toBe("order_locked");
    const rm = await removeLine(order.id, order.lines[0].id);
    expect(rm.status).toBe(409);
    expect(rm.body.error.code).toBe("order_locked");
    expect((await getOrder(order.id)).lines).toHaveLength(1);

    // Signing still provisions exactly what the document shows.
    expect((await sign(contract)).status).toBe(200);
    expect(await assetCount()).toBe(1);
  });

  it("refuses adding and removing a line on an active order", async () => {
    const { order, contract } = await approvedDeal();
    expect((await sign(contract)).status).toBe(200);
    expect((await getOrder(order.id)).status).toBe("active");
    expect((await addLine(order.id, BIG)).body.error.code).toBe("order_locked");
    expect((await removeLine(order.id, order.lines[0].id)).body.error.code).toBe("order_locked");
  });

  it("signing refuses when the order moved after the contract was generated", async () => {
    const { order, contract } = await approvedDeal();
    // Any path that changes the order behind the contract (an older record, a future endpoint).
    const ctx = {
      requestId: "t",
      sid,
      ip: "192.0.2.10",
      source: "ui" as const,
      store: getStore(),
      params: {},
    };
    const stored = await getRecord<any>(ctx, "order", order.id);
    await putRecord(ctx, "order", { ...stored, rev: stored.rev + 1 }, false);

    const res = await sign(contract);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("order_changed");
    expect(res.body.error.message).toContain("generate a new one");
    expect(await assetCount()).toBe(0);
    expect((await getOrder(order.id)).status).toBe("draft");
  });
});

describe("restoring a contract from the bin", () => {
  it("refuses when the order changed while the contract was in the bin", async () => {
    const { order, contract } = await approvedDeal();
    expect((await binContract(contract.id)).status).toBe(200);
    // The order is open again: the deal grows past what the binned contract shows.
    expect((await addLine(order.id, BIG)).status).toBe(201);

    const res = await restore(contract.id);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("restore_conflict");
    expect(res.body.error.message).toContain("changed after this contract was generated");
  });

  it("refuses when another contract was generated for the order meanwhile", async () => {
    const { order, contract } = await approvedDeal();
    await binContract(contract.id);
    const second = (await generate(order.id)).body;
    expect(second.number).toBeTruthy();

    const res = await restore(contract.id);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("restore_conflict");
    expect(res.body.error.message).toContain(second.number);
  });

  it("refuses when the order now needs a discount approval it does not have", async () => {
    const { order, contract } = await approvedDeal();
    await binContract(contract.id);
    const line = (await getOrder(order.id)).lines[0];
    const adj = await call(
      ep.adjustOrderLine,
      "PATCH",
      `/api/v1/orders/${order.id}/lines/${line.id}`,
      { discountBps: 4000 },
      { id: order.id, lineId: line.id },
    );
    expect(adj.status).toBe(200);
    const res = await restore(contract.id);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("restore_conflict");
  });

  it("restores when nothing changed, and the contract can still be signed", async () => {
    const { contract } = await approvedDeal();
    await binContract(contract.id);
    expect((await restore(contract.id)).status).toBe(200);
    expect((await sign(contract)).status).toBe(200);
    expect(await assetCount()).toBe(1);
  });
});

describe("isOrderOpen", () => {
  const order = { id: "ord_1", status: "draft", contractId: undefined } as any;
  it("is the same rule the API enforces", () => {
    expect(isOrderOpen(order, [])).toBe(true);
    expect(isOrderOpen(order, [{ orderId: "ord_2" }])).toBe(true);
    expect(isOrderOpen(order, [{ orderId: "ord_1" }])).toBe(false);
    expect(isOrderOpen({ ...order, status: "active" }, [])).toBe(false);
    expect(isOrderOpen({ ...order, contractId: "ctr_1" }, [])).toBe(false);
  });
});
