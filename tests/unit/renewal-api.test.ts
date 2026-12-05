import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));

const { toRoute } = await import("@/lib/api/endpoint");
const ep = {
  ...(await import("@/lib/api/endpoints/accounts")),
  ...(await import("@/lib/api/endpoints/orders")),
  ...(await import("@/lib/api/endpoints/contracts")),
  ...(await import("@/lib/api/endpoints/assets")),
  ...(await import("@/lib/api/endpoints/amendments")),
  ...(await import("@/lib/api/endpoints/related")),
};
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");
const { parseDoc } = await import("@/lib/editor/changes");
const { hashDocument } = await import("@/lib/hash");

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

const LINES = [
  { productId: "pinecrest-analytics", qty: 120, termMonths: 12 },
  { productId: "tidewell-vault", qty: 5, termMonths: 36 },
  { productId: "gateway-hub", qty: 2, termMonths: 0 },
];

async function approvedContract(lines = LINES) {
  const created = (await call(ep.createAccount, "POST", "/api/v1/accounts", {})).body;
  // Accounts get a random country and currency; these tests assert USD amounts, so pin it.
  const account = (
    await call(
      ep.patchAccount,
      "PATCH",
      `/api/v1/accounts/${created.id}`,
      { currency: "USD" },
      { id: created.id },
    )
  ).body;
  const order = (await call(ep.createOrder, "POST", "/api/v1/orders", { accountId: account.id }))
    .body;
  for (const l of lines)
    await call(ep.addOrderLine, "POST", `/api/v1/orders/${order.id}/lines`, l, { id: order.id });
  const c = (await call(ep.createContract, "POST", "/api/v1/contracts", { orderId: order.id }))
    .body;
  await tr(c.id, "in_review");
  const approved = await tr(c.id, "approved");
  return { account, order, contract: approved.body };
}
const tr = (id: string, to: string) =>
  call(ep.transitionContract, "POST", `/api/v1/contracts/${id}/transition`, { to }, { id });
const hashOf = (c: any) => hashDocument(parseDoc(c.doc).toJSON());
async function sign(c: any, over: any = {}) {
  return call(
    ep.signContractEndpoint,
    "POST",
    `/api/v1/contracts/${c.id}/sign`,
    { typedName: "Pat Example", consent: true, documentHash: await hashOf(c), ...over },
    { id: c.id },
  );
}
describe("renewal quote", () => {
  it("renews term based assets at current quantity, skips one time items, links both ways", async () => {
    const { contract, account } = await approvedContract();
    await sign(contract);
    const r = await call(
      ep.startRenewal,
      "POST",
      `/api/v1/contracts/${contract.id}/renewal`,
      {},
      { id: contract.id },
    );
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({
      status: "draft",
      accountId: account.id,
      renewsContractId: contract.id,
      currency: "USD",
    });
    expect(r.body.lines.map((l: any) => [l.productId, l.qty, l.termMonths]).sort()).toEqual([
      ["pinecrest-analytics", 120, 12],
      ["tidewell-vault", 5, 36],
    ]);

    const rel = (
      await call(ep.listRelated, "GET", `/api/v1/related?type=contract&id=${contract.id}`)
    ).body.data as any[];
    expect(rel.find((x) => x.relation === "Renewal quote")?.id).toBe(r.body.id);
    const back = (await call(ep.listRelated, "GET", `/api/v1/related?type=order&id=${r.body.id}`))
      .body.data as any[];
    expect(back.find((x) => x.relation === "Renews")?.id).toBe(contract.id);

    // One open renewal at a time, and the error says which.
    const again = await call(
      ep.startRenewal,
      "POST",
      `/api/v1/contracts/${contract.id}/renewal`,
      {},
      { id: contract.id },
    );
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("renewal_in_progress");
    expect(again.body.error.details.orderId).toBe(r.body.id);
  });

  it("applies a chosen yearly uplift only to uplift products, within the catalog cap", async () => {
    const { contract } = await approvedContract();
    await sign(contract);
    const r = await call(
      ep.startRenewal,
      "POST",
      `/api/v1/contracts/${contract.id}/renewal`,
      { upliftAnnualBps: 1200 },
      { id: contract.id },
    );
    expect(r.status).toBe(201);
    const vault = r.body.lines.find((l: any) => l.productId === "tidewell-vault");
    const analytics = r.body.lines.find((l: any) => l.productId === "pinecrest-analytics");
    expect(vault.adjust).toEqual({ upliftAnnualBps: 1200 });
    expect(analytics.adjust).toBeUndefined();
    // 12% a year would pass the 15% cap in year three, so the trace shows the cap limiting it.
    expect(vault.pricing.schedule.some((y: any) => y.capped)).toBe(true);
  });

  it("only renews an active master contract, and validates the uplift", async () => {
    const { contract } = await approvedContract();
    const notYet = await call(
      ep.startRenewal,
      "POST",
      `/api/v1/contracts/${contract.id}/renewal`,
      {},
      { id: contract.id },
    );
    expect(notYet.status).toBe(409);
    expect(notYet.body.error.code).toBe("not_renewable");
    await sign(contract);
    const bad = await call(
      ep.startRenewal,
      "POST",
      `/api/v1/contracts/${contract.id}/renewal`,
      { upliftAnnualBps: 5000 },
      { id: contract.id },
    );
    expect(bad.status).toBe(422);
  });

  it("has nothing to renew when every item is one time", async () => {
    const { contract } = await approvedContract([
      { productId: "gateway-hub", qty: 2, termMonths: 0 },
    ]);
    await sign(contract);
    const r = await call(
      ep.startRenewal,
      "POST",
      `/api/v1/contracts/${contract.id}/renewal`,
      {},
      { id: contract.id },
    );
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe("nothing_to_renew");
  });
});

describe("renewal term (review finding P1-8)", () => {
  const renew = (id: string) =>
    call(ep.startRenewal, "POST", `/api/v1/contracts/${id}/renewal`, {}, { id });
  const assets = async () =>
    (await call(ep.listAssets, "GET", "/api/v1/assets")).body.data as any[];
  const get = async (id: string) =>
    (await call(ep.getContract, "GET", `/api/v1/contracts/${id}`, undefined, { id })).body;

  async function renewAndSign(contractId: string) {
    const o = (await renew(contractId)).body;
    const c = (await call(ep.createContract, "POST", "/api/v1/contracts", { orderId: o.id })).body;
    await tr(c.id, "in_review");
    const signed = await sign((await tr(c.id, "approved")).body);
    expect(signed.status).toBe(200);
    return { order: o, contract: signed.body };
  }

  it("starts the day the current term ends, so the terms never overlap", async () => {
    const { contract } = await approvedContract([
      { productId: "pinecrest-analytics", qty: 120, termMonths: 12 },
    ]);
    await sign(contract);
    const [old] = await assets();
    const { order, contract: renewal } = await renewAndSign(contract.id);
    expect(order.startsOn).toBe(old.termEnd);
    expect(renewal.effectiveDate).toBe(old.termEnd);
    const fresh = (await assets()).find((a) => a.contractId === renewal.id);
    expect(fresh.termStart).toBe(old.termEnd);
    expect(fresh.termStart >= old.termEnd).toBe(true);
  });

  it("with mixed terms, starts when the last one ends", async () => {
    const { contract } = await approvedContract();
    await sign(contract);
    const ends = (await assets())
      .map((a) => a.termEnd)
      .filter(Boolean)
      .sort();
    const o = (await renew(contract.id)).body;
    expect(o.startsOn).toBe(ends.at(-1));
  });

  it("a renewed contract cannot be renewed again, and points to its renewal", async () => {
    const { contract } = await approvedContract([
      { productId: "pinecrest-analytics", qty: 120, termMonths: 12 },
    ]);
    await sign(contract);
    const { contract: renewal } = await renewAndSign(contract.id);
    const renewed = await get(contract.id);
    expect(renewed.renewedByContractId).toBe(renewal.id);
    expect(renewed.audit.at(-1)).toMatchObject({ type: "renewed" });
    const again = await renew(contract.id);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("already_renewed");
    expect(again.body.error.details.contractId).toBe(renewal.id);
    // The renewal itself can be renewed in turn.
    expect((await renew(renewal.id)).status).toBe(201);
  });
});
