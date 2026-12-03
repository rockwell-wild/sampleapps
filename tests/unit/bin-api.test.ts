import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));

const { toRoute } = await import("@/lib/api/endpoint");
const ep = {
  ...(await import("@/lib/api/endpoints/accounts")),
  ...(await import("@/lib/api/endpoints/orders")),
  ...(await import("@/lib/api/endpoints/contracts")),
  ...(await import("@/lib/api/endpoints/bin")),
};
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");

let cookie = "";
beforeEach(async () => {
  __resetMemoryLimiter();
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

const mkAccount = async (withSampleHistory = false) =>
  (await call(ep.createAccount, "POST", "/api/v1/accounts", { withSampleHistory })).body;
const mkOrder = async (accountId: string) => {
  const o = (await call(ep.createOrder, "POST", "/api/v1/orders", { accountId })).body;
  await call(
    ep.addOrderLine,
    "POST",
    `/api/v1/orders/${o.id}/lines`,
    { productId: "marlowe-care", qty: 250, termMonths: 12 },
    { id: o.id },
  );
  return o;
};
const mkContract = async (orderId: string) =>
  (await call(ep.createContract, "POST", "/api/v1/contracts", { orderId })).body;
const del = (kind: "orders" | "contracts" | "accounts", id: string, e: any) =>
  call(e, "DELETE", `/api/v1/${kind}/${id}`, undefined, { id });
const bin = async () => (await call(ep.binList, "GET", "/api/v1/bin")).body.data as any[];
const restore = (kind: string, id: string) =>
  call(ep.binRestore, "POST", `/api/v1/bin/${kind}/${id}/restore`, undefined, { kind, id });

describe("recycle bin", () => {
  it("deleting an order takes its contract along, hides both everywhere, and restore brings both back", async () => {
    const a = await mkAccount();
    const o = await mkOrder(a.id);
    const c = await mkContract(o.id);

    expect((await del("orders", o.id, ep.deleteOrderEndpoint)).status).toBe(200);
    expect(
      (await call(ep.getOrder, "GET", `/api/v1/orders/${o.id}`, undefined, { id: o.id })).status,
    ).toBe(404);
    expect(
      (await call(ep.getContract, "GET", `/api/v1/contracts/${c.id}`, undefined, { id: c.id }))
        .status,
    ).toBe(404);
    expect((await call(ep.listOrders, "GET", "/api/v1/orders")).body.data).toHaveLength(0);
    expect((await call(ep.listContracts, "GET", "/api/v1/contracts")).body.data).toHaveLength(0);

    const items = await bin();
    expect(items.map((i) => i.kind).sort()).toEqual(["contract", "order"]);
    expect(items.find((i) => i.kind === "contract").via).toMatchObject({ kind: "order", id: o.id });

    // the contract cannot come back before its order
    expect((await restore("contract", c.id)).body.error.code).toBe("restore_parent_first");
    expect((await restore("order", o.id)).status).toBe(200);
    expect(await bin()).toHaveLength(0);
    expect(
      (await call(ep.getContract, "GET", `/api/v1/contracts/${c.id}`, undefined, { id: c.id }))
        .status,
    ).toBe(200);
  });

  it("a deleted contract alone can be restored", async () => {
    const a = await mkAccount();
    const o = await mkOrder(a.id);
    const c = await mkContract(o.id);
    expect((await del("contracts", c.id, ep.deleteContractEndpoint)).status).toBe(200);
    expect((await call(ep.listContracts, "GET", "/api/v1/contracts")).body.data).toHaveLength(0);
    expect((await restore("contract", c.id)).status).toBe(200);
    expect((await call(ep.listContracts, "GET", "/api/v1/contracts")).body.data).toHaveLength(1);
  });

  it("an account with orders goes to the bin with them, and the last account cannot be deleted", async () => {
    const keep = await mkAccount();
    const gone = await mkAccount();
    const o = await mkOrder(gone.id);
    await mkContract(o.id);
    expect((await del("accounts", gone.id, ep.deleteAccountEndpoint)).status).toBe(200);
    expect((await bin()).map((i) => i.kind).sort()).toEqual(["account", "contract", "order"]);

    const last = await del("accounts", keep.id, ep.deleteAccountEndpoint);
    expect(last).toMatchObject({ status: 409, body: { error: { code: "not_deletable" } } });

    expect((await restore("account", gone.id)).status).toBe(200);
    expect(await bin()).toHaveLength(0);
    expect((await call(ep.listOrders, "GET", "/api/v1/orders")).body.data).toHaveLength(1);
  });

  it("signed and active records are protected", async () => {
    const sample = await mkAccount(true); // seeds a prior customer with a signed, active contract
    const orders = (await call(ep.listOrders, "GET", "/api/v1/orders")).body.data as any[];
    const active = orders.find((o) => o.status === "active");
    expect(active).toBeTruthy();
    expect((await del("orders", active.id, ep.deleteOrderEndpoint)).body.error.code).toBe(
      "not_deletable",
    );
    const contracts = (await call(ep.listContracts, "GET", "/api/v1/contracts")).body.data as any[];
    const signed = contracts.find((c) => c.status === "active");
    expect((await del("contracts", signed.id, ep.deleteContractEndpoint)).body.error.code).toBe(
      "not_deletable",
    );
    expect(
      (await del("accounts", active.accountId, ep.deleteAccountEndpoint)).body.error.code,
    ).toBe("not_deletable");
    expect(sample.id).toBeTruthy();
    expect(await bin()).toHaveLength(0);
  });

  it("purge removes an item for good (with what went with it); empty bin removes everything", async () => {
    const a = await mkAccount();
    const o1 = await mkOrder(a.id);
    const c1 = await mkContract(o1.id);
    const o2 = await mkOrder(a.id);
    await del("orders", o1.id, ep.deleteOrderEndpoint);
    await del("orders", o2.id, ep.deleteOrderEndpoint);
    expect(await bin()).toHaveLength(3);

    const p = await call(ep.binPurge, "DELETE", `/api/v1/bin/order/${o1.id}`, undefined, {
      kind: "order",
      id: o1.id,
    });
    expect(p.status).toBe(200);
    expect((await bin()).map((i) => i.id)).toEqual([o2.id]); // order and contract of o1 are gone
    expect((await restore("contract", c1.id)).status).toBe(404);

    const e = await call(ep.binEmpty, "DELETE", "/api/v1/bin");
    expect(e.body.removed).toBe(1);
    expect(await bin()).toHaveLength(0);
  });

  it("only deleted items are in the bin, and an unknown kind is not found", async () => {
    const a = await mkAccount();
    const o = await mkOrder(a.id);
    expect((await restore("order", o.id)).status).toBe(404); // not deleted
    expect((await restore("asset", o.id)).status).toBe(404);
  });

  it("the bin is private to the session", async () => {
    const a = await mkAccount();
    const o = await mkOrder(a.id);
    await del("orders", o.id, ep.deleteOrderEndpoint);
    cookie = `sid=${await signSessionId(newSessionId(), "s".repeat(40))}`;
    expect(await bin()).toHaveLength(0);
  });
});
