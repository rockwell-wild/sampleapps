import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Two requests racing through the same guard (review finding P1-4): two tabs, two devices on a shared
 * workspace, a click and an assistant confirm, or a client retry. Exactly one wins; nothing is
 * duplicated.
 */

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));

// A store that yields between operations, as Redis does over the network, so racing requests interleave.
{
  const { createMemoryStore: mk } = await import("@/lib/store/memory");
  const inner = mk();
  const slow = Object.fromEntries(
    Object.entries(inner).map(([k, f]) => [
      k,
      async (...args: unknown[]) => {
        await new Promise((r) => setTimeout(r, 0));
        return (f as (...a: unknown[]) => unknown)(...args);
      },
    ]),
  );
  (globalThis as { __memStore?: unknown }).__memStore = slow;
}

const { toRoute } = await import("@/lib/api/endpoint");
const ep = {
  ...(await import("@/lib/api/endpoints/accounts")),
  ...(await import("@/lib/api/endpoints/orders")),
  ...(await import("@/lib/api/endpoints/contracts")),
  ...(await import("@/lib/api/endpoints/assets")),
  ...(await import("@/lib/api/endpoints/amendments")),
  ...(await import("@/lib/api/endpoints/chat")),
};
const { putPending } = await import("@/lib/chat/history");
const { getStore } = await import("@/lib/store");
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");
const { parseDoc } = await import("@/lib/editor/changes");
const { hashDocument } = await import("@/lib/hash");
const { createMemoryStore } = await import("@/lib/store/memory");
const { withLock } = await import("@/lib/data/lock");
const { derivedId, MAX_RECORDS_PER_SESSION } = await import("@/lib/data/records");
const { createJoinCode, redeemJoinCode } = await import("@/lib/workspace");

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
const assets = async () => (await call(ep.listAssets, "GET", "/api/v1/assets")).body.data as any[];
const both = <T>(f: () => Promise<T>) => Promise.all([f(), f()]);
const statuses = (rs: { status: number }[]) => rs.map((r) => r.status).sort();

async function order() {
  const account = (await call(ep.createAccount, "POST", "/api/v1/accounts", {})).body;
  const o = (await call(ep.createOrder, "POST", "/api/v1/orders", { accountId: account.id })).body;
  for (const line of [
    { productId: "pinecrest-analytics", qty: 10, termMonths: 12 },
    { productId: "gateway-hub", qty: 1, termMonths: 0 },
  ])
    await call(ep.addOrderLine, "POST", `/api/v1/orders/${o.id}/lines`, line, { id: o.id });
  return o;
}
async function approved() {
  const o = await order();
  const c = (await generate(o.id)).body;
  await tr(c.id, "in_review");
  return (await tr(c.id, "approved")).body;
}

describe("racing requests", () => {
  it("two signatures at once create the assets once", async () => {
    const c = await approved();
    const rs = await both(() => sign(c));
    expect(statuses(rs)).toEqual([200, 409]);
    expect(await assets()).toHaveLength(2);
  });

  it("two contract generations for one order create one contract", async () => {
    const o = await order();
    const rs = await both(() => generate(o.id));
    expect(statuses(rs)).toEqual([201, 409]);
    const list = (await call(ep.listContracts, "GET", "/api/v1/contracts")).body.data;
    expect(list.filter((c: any) => c.orderId === o.id)).toHaveLength(1);
  });

  it("two amendments started at once open one", async () => {
    const c = await approved();
    await sign(c);
    const rs = await both(() =>
      call(
        ep.createAmendment,
        "POST",
        `/api/v1/contracts/${c.id}/amendments`,
        { mode: "terms" },
        {
          id: c.id,
        },
      ),
    );
    expect(statuses(rs)).toEqual([201, 409]);
    expect((await call(ep.listAmendments, "GET", "/api/v1/amendments")).body.data).toHaveLength(1);
  });

  it("two signed amendments on one ledger are applied one after the other, none lost", async () => {
    const c = await approved();
    await sign(c);
    const seats = (await assets()).find((a) => a.productId === "pinecrest-analytics");
    const a1 = (
      await call(
        ep.createAmendment,
        "POST",
        `/api/v1/contracts/${c.id}/amendments`,
        { mode: "lines" },
        { id: c.id },
      )
    ).body;
    await call(
      ep.patchAmendment,
      "PATCH",
      `/api/v1/amendments/${a1.id}`,
      {
        ops: [{ op: "changeQty", assetId: seats.id, qty: 20 }],
      },
      { id: a1.id },
    );
    const ac = (
      await call(
        ep.createAmendmentContract,
        "POST",
        `/api/v1/amendments/${a1.id}/contract`,
        undefined,
        { id: a1.id },
      )
    ).body.contract;
    await tr(ac.id, "in_review");
    const ready = (await tr(ac.id, "approved")).body;
    const rs = await both(() => sign(ready));
    expect(statuses(rs)).toEqual([200, 409]);
    const after = (await assets()).find((a) => a.id === seats.id);
    expect(after.qty).toBe(20);
    expect(after.revisions).toHaveLength(1);
  });

  it("two assistant confirms at once run the action once", async () => {
    const c = await approved();
    const sid = cookie.slice(4).split(".")[0]!;
    const t = new Date();
    await putPending(getStore(), sid, {
      id: "act_race0001",
      kind: "sign",
      status: "pending",
      summary: `Sign ${c.number} as Pat Example`,
      facts: [],
      args: { contractId: c.id, typedName: "Pat Example" },
      docHash: await hashDocument(parseDoc(c.doc).toJSON()),
      createdAt: t.toISOString(),
      expiresAt: new Date(t.getTime() + 600_000).toISOString(),
    });
    const rs = await both(() =>
      call(
        ep.decideChatAction,
        "POST",
        "/api/v1/chat/actions/act_race0001",
        { decision: "confirm" },
        {
          id: "act_race0001",
        },
      ),
    );
    expect(statuses(rs)).toEqual([200, 409]);
    expect(rs.find((r) => r.status === 200)!.body.action.status).toBe("confirmed");
    expect(await assets()).toHaveLength(2);
  });

  it("creates racing at the record cap never leave the session over it", async () => {
    const sid = newSessionId();
    cookie = `sid=${await signSessionId(sid, "s".repeat(40))}`;
    const filler = Object.fromEntries(
      Array.from({ length: MAX_RECORDS_PER_SESSION - 1 }, (_, i) => [`nte_${i}`, "{}"]),
    );
    await getStore().hset(`s:${sid}:note`, filler);
    const rs = await Promise.all(
      Array.from({ length: 4 }, () => call(ep.createAccount, "POST", "/api/v1/accounts", {})),
    );
    const created = rs.filter((r) => r.status === 201).length;
    expect(created).toBeLessThanOrEqual(1);
    for (const r of rs.filter((r) => r.status !== 201)) {
      expect(r.status).toBe(409);
      expect(r.body.error.code).toBe("limit_reached");
    }
    const accounts = await call(ep.listAccounts, "GET", "/api/v1/accounts");
    expect(accounts.body.data).toHaveLength(created);
    expect(await getStore().hlen(`s:${sid}:account`)).toBe(created);
  });

  it("asset ids come from the contract and line, so writing them again replaces them", () => {
    expect(derivedId("ast", "ctr_a:ln_1")).toBe(derivedId("ast", "ctr_a:ln_1"));
    expect(derivedId("ast", "ctr_a:ln_1")).not.toBe(derivedId("ast", "ctr_a:ln_2"));
    expect(derivedId("ast", "ctr_a:ln_1")).toMatch(/^ast_[a-z0-9]{8}$/);
  });
});

describe("locks and single-use codes", () => {
  it("a lock refuses a second holder, and frees itself after an error", async () => {
    const store = createMemoryStore();
    const ctx = { sid: "s1", store };
    let release!: () => void;
    const held = withLock(ctx, "x", () => new Promise<void>((r) => (release = r)));
    await expect(withLock(ctx, "x", async () => 1)).rejects.toMatchObject({
      status: 409,
      code: "in_progress",
    });
    expect(await withLock(ctx, "y", async () => 2)).toBe(2);
    release();
    await held;
    await expect(
      withLock(ctx, "x", async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(await withLock(ctx, "x", async () => 3)).toBe(3);
  });

  it("an expired lock does not delete a newer holder's lock", async () => {
    let t = 0;
    const store = createMemoryStore(() => t);
    expect(await store.setNx("k", "old", 30)).toBe(true);
    expect(await store.setNx("k", "new", 30)).toBe(false);
    t = 30_000;
    expect(await store.setNx("k", "new", 30)).toBe(true);
    await store.delIfEquals("k", "old");
    expect(await store.get("k")).toBe("new");
  });

  it("a join code works once, even when two devices redeem it at the same moment", async () => {
    const store = createMemoryStore();
    const code = await createJoinCode({ sid: "s_owner", store } as never);
    const [a, b] = await Promise.all([redeemJoinCode(store, code), redeemJoinCode(store, code)]);
    expect([a, b].filter(Boolean)).toEqual(["s_owner"]);
  });
});
