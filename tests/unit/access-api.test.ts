import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));

const { toRoute, invoke } = await import("@/lib/api/endpoint");
const ep = {
  ...(await import("@/lib/api/endpoints/access")),
  ...(await import("@/lib/api/endpoints/accounts")),
  ...(await import("@/lib/api/endpoints/orders")),
  ...(await import("@/lib/api/endpoints/export")),
  ...(await import("@/lib/api/endpoints/search")),
  ...(await import("@/lib/api/endpoints/reports")),
  ...(await import("@/lib/api/endpoints/dashboards")),
  ...(await import("@/lib/api/endpoints/objects")),
  ...(await import("@/lib/api/endpoints/samples")),
  ...(await import("@/lib/api/endpoints/bin")),
  ...(await import("@/lib/api/endpoints/session")),
  ...(await import("@/lib/api/endpoints/activity")),
  ...(await import("@/lib/api/endpoints/notes")),
  ...(await import("@/lib/api/endpoints/related")),
  ...(await import("@/lib/api/endpoints/contracts")),
};
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");
const { getStore } = await import("@/lib/store");

let sid = "";
let cookie = "";
beforeEach(async () => {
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
const runAs = (profile: string, sets: string[] = []) =>
  call(ep.putAccess, "PUT", "/api/v1/access", { profile, sets });
const load = () => call(ep.loadSample, "POST", "/api/v1/samples", { kind: "deals" });

describe("run as and enforcement", () => {
  it("starts as administrator and lists the profiles", async () => {
    const r = await call(ep.getAccess, "GET", "/api/v1/access");
    expect(r.body.profile).toBe("admin");
    expect(r.body.profiles.map((p: { id: string }) => p.id)).toEqual([
      "admin",
      "manager",
      "rep",
      "support",
      "readonly",
    ]);
    expect(r.body.permissions).toContain("setup:manage");
  });

  it("a read only profile can read and is refused every write, with a reason", async () => {
    await load();
    await runAs("readonly");
    expect((await call(ep.listAccounts, "GET", "/api/v1/accounts")).status).toBe(200);
    const w = await call(ep.createAccount, "POST", "/api/v1/accounts", {});
    expect(w.status).toBe(403);
    expect(w.body.error.code).toBe("forbidden");
    expect(w.body.error.message).toMatch(/Read Only is not allowed to create accounts\./);
    expect(w.body.error.details.permission).toBe("account:create");
  });

  it("a rep can create and edit but cannot delete, approve, export or change setup", async () => {
    await load();
    await runAs("rep");
    const accounts = (await call(ep.listAccounts, "GET", "/api/v1/accounts")).body.data;
    expect(
      (await call(ep.createOrder, "POST", "/api/v1/orders", { accountId: accounts[0].id })).status,
    ).toBe(201);
    const orders = (await call(ep.listOrders, "GET", "/api/v1/orders")).body.data;
    const id = orders[0].id;
    expect(
      (await call(ep.deleteOrderEndpoint, "DELETE", `/api/v1/orders/${id}`, undefined, { id }))
        .status,
    ).toBe(403);
    expect((await call(ep.exportEndpoint, "GET", "/api/v1/export")).status).toBe(403);
    expect((await call(ep.binList, "GET", "/api/v1/bin")).status).toBe(403);
    expect(
      (
        await call(ep.createObject, "POST", "/api/v1/objects", {
          api: "site",
          label: "Site",
          plural: "Sites",
          description: "",
        })
      ).status,
    ).toBe(403);
    // Asking for approval is an edit; deciding it is not.
    const ask = await call(
      ep.decideOrderApproval,
      "POST",
      `/api/v1/orders/${id}/approval`,
      { action: "approve" },
      { id },
    );
    expect(ask.status).toBe(403);
    expect(ask.body.error.details.permission).toBe("order:approve");
  });

  it("a manager exports and uses the bin but still cannot change setup", async () => {
    await load();
    await runAs("manager");
    expect((await call(ep.exportEndpoint, "GET", "/api/v1/export")).status).toBe(200);
    expect((await call(ep.binList, "GET", "/api/v1/bin")).status).toBe(200);
    expect(
      (
        await call(ep.createPermset, "POST", "/api/v1/access/permission-sets", {
          name: "x",
          permissions: [],
        })
      ).status,
    ).toBe(403);
  });

  it("a permission set adds exactly what it says on top of the profile", async () => {
    await load();
    const set = (
      await call(ep.createPermset, "POST", "/api/v1/access/permission-sets", {
        name: "Can export",
        permissions: ["data:export"],
      })
    ).body;
    await runAs("rep");
    expect((await call(ep.exportEndpoint, "GET", "/api/v1/export")).status).toBe(403);
    await runAs("rep", [set.id]);
    expect((await call(ep.exportEndpoint, "GET", "/api/v1/export")).status).toBe(200);
    expect((await call(ep.binList, "GET", "/api/v1/bin")).status).toBe(403);
  });

  it("can always switch back, and reset restores the administrator", async () => {
    await runAs("readonly");
    expect((await runAs("admin")).body.profile).toBe("admin");
    await runAs("readonly");
    expect((await call(ep.resetSession, "POST", "/api/v1/session/reset")).status).toBe(200);
    expect((await call(ep.getAccess, "GET", "/api/v1/access")).body.profile).toBe("admin");
  });

  it("rejects unknown profiles and ignores unknown permission set ids", async () => {
    expect((await runAs("root")).status).toBe(422);
    const r = await runAs("rep", ["ps_zzzzzzzz"]);
    expect(r.body.sets).toEqual([]);
    expect(
      (
        await call(ep.createPermset, "POST", "/api/v1/access/permission-sets", {
          name: "Bad",
          permissions: ["nothing:real"],
        })
      ).status,
    ).toBe(422);
  });

  it("search only returns record types the profile can read", async () => {
    await load();
    const kinds = async () =>
      new Set(
        (await call(ep.searchEndpoint, "GET", "/api/v1/search?q=ORD")).body.data.map(
          (r: { kind: string }) => r.kind,
        ),
      );
    expect((await kinds()).has("order")).toBe(true);
    await runAs("support");
    expect((await kinds()).has("order")).toBe(false);
    const all = (await call(ep.searchEndpoint, "GET", "/api/v1/search")).body.data;
    expect(all.length).toBeGreaterThan(0);
    expect(all.some((r: { kind: string }) => r.kind === "order")).toBe(false);
  });

  it("support cannot open orders, a record's timeline or notes for hidden kinds", async () => {
    await load();
    const order = (await call(ep.listOrders, "GET", "/api/v1/orders")).body.data[0];
    await runAs("support");
    expect((await call(ep.listOrders, "GET", "/api/v1/orders")).status).toBe(403);
    const q = `?kind=order&id=${order.id}`;
    const act = await call(ep.activityEndpoint, "GET", `/api/v1/activity${q}`);
    expect(act.status).toBe(403);
    expect((await call(ep.listNotes, "GET", `/api/v1/notes${q}`)).status).toBe(403);
    const rel = await call(ep.listRelated, "GET", `/api/v1/related?type=order&id=${order.id}`);
    expect(rel.status).toBe(403);
  });

  it("related links leave out record types the profile cannot read", async () => {
    await load();
    const acct = (await call(ep.listAccounts, "GET", "/api/v1/accounts")).body.data[0];
    const types = async () =>
      (
        await call(ep.listRelated, "GET", `/api/v1/related?type=account&id=${acct.id}`)
      ).body.data.map((r: { type: string }) => r.type);
    expect(await types()).toContain("order");
    await runAs("support");
    expect(await types()).not.toContain("order");
  });

  it("reports on a hidden source are refused, and the source list and dashboards drop to what is readable", async () => {
    await load();
    const ids = async () =>
      (await call(ep.reportSources, "GET", "/api/v1/reports/sources")).body.data.map(
        (s: { id: string }) => s.id,
      );
    expect(await ids()).toContain("orders");
    await runAs("support");
    const list = await ids();
    expect(list).not.toContain("orders");
    expect(list).not.toContain("lines");
    expect(list).toContain("accounts");
    const saved = await call(ep.runSaved, "POST", "/api/v1/reports/std_stages/run", undefined, {
      id: "std_stages",
    });
    expect(saved.status).toBe(403);
    const dash = await call(
      ep.runDashboard,
      "POST",
      "/api/v1/dashboards/std_sales/run",
      {},
      {
        id: "std_sales",
      },
    );
    expect(dash.status).toBe(200);
    const comps = dash.body.components as { result: unknown; error: string | null }[];
    expect(comps.some((c) => c.result === null && /cannot see the data/.test(c.error ?? ""))).toBe(
      true,
    );
  });

  it("the assistant's in-process calls are checked the same way", async () => {
    await runAs("readonly");
    const out = await invoke(
      ep.createAccount,
      { requestId: "r1", sid, ip: "1.1.1.1", store: getStore(), params: {} },
      {},
    );
    expect(out.result.status).toBe(403);
    expect(out.event.status).toBe(403);
  });
});

describe("contract approval needs order:approve when the approval rule flags the contract", () => {
  const tr = (id: string, to: string) =>
    call(ep.transitionContract, "POST", `/api/v1/contracts/${id}/transition`, { to }, { id });
  async function dealAsRep(line: { productId: string; qty: number; termMonths: number }) {
    await runAs("rep");
    const account = (await call(ep.createAccount, "POST", "/api/v1/accounts", {})).body;
    const order = (await call(ep.createOrder, "POST", "/api/v1/orders", { accountId: account.id }))
      .body;
    await call(ep.addOrderLine, "POST", `/api/v1/orders/${order.id}/lines`, line, {
      id: order.id,
    });
    const c = await call(ep.createContract, "POST", "/api/v1/contracts", { orderId: order.id });
    expect(c.status).toBe(201);
    return c.body;
  }
  const BIG = { productId: "pinecrest-analytics", qty: 2000, termMonths: 36 };
  const SMALL = { productId: "pinecrest-analytics", qty: 10, termMonths: 12 };

  it("a rep sends a flagged contract for approval but cannot approve it; a manager can", async () => {
    const c = await dealAsRep(BIG);
    const rule = await call(
      ep.getContractApproval,
      "GET",
      `/api/v1/contracts/${c.id}/approval`,
      undefined,
      { id: c.id },
    );
    expect(rule.body.required).toBe(true);

    expect((await tr(c.id, "in_review")).status).toBe(200);
    const refused = await tr(c.id, "approved");
    expect(refused.status).toBe(403);
    expect(refused.body.error.details.permission).toBe("order:approve");
    expect(refused.body.error.message).toMatch(
      /Sales Rep is not allowed to approve discounts and contracts/,
    );
    const still = await call(ep.getContract, "GET", `/api/v1/contracts/${c.id}`, undefined, {
      id: c.id,
    });
    expect(still.body.status).toBe("in_review");

    await runAs("manager");
    expect((await tr(c.id, "approved")).status).toBe(200);
  });

  it("a rep approves a contract the rule does not flag", async () => {
    const c = await dealAsRep(SMALL);
    expect((await tr(c.id, "in_review")).status).toBe(200);
    expect((await tr(c.id, "approved")).status).toBe(200);
  });
});
