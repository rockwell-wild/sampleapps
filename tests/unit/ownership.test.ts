import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));

const { toRoute } = await import("@/lib/api/endpoint");
const ep = {
  ...(await import("@/lib/api/endpoints/access")),
  ...(await import("@/lib/api/endpoints/accounts")),
  ...(await import("@/lib/api/endpoints/orders")),
  ...(await import("@/lib/api/endpoints/reports")),
  ...(await import("@/lib/api/endpoints/dashboards")),
  ...(await import("@/lib/api/endpoints/samples")),
  ...(await import("@/lib/api/endpoints/contracts")),
  ...(await import("@/lib/api/endpoints/amendments")),
};
const { parseDoc } = await import("@/lib/editor/changes");
const { hashDocument } = await import("@/lib/hash");
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");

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
const as = (user: string) => call(ep.putAccess, "PUT", "/api/v1/access", { user, sets: [] });
const newAccount = async () => (await call(ep.createAccount, "POST", "/api/v1/accounts", {})).body;
const patch = (id: string) =>
  call(ep.patchAccount, "PATCH", `/api/v1/accounts/${id}`, { name: "Renamed Co" }, { id });

describe("ownership", () => {
  it("stamps the person you run as on what you create", async () => {
    expect((await newAccount()).ownerId).toBe("u_admin");
    await as("u_rep1");
    const a = await newAccount();
    expect(a.ownerId).toBe("u_rep1");
    const o = (await call(ep.createOrder, "POST", "/api/v1/orders", { accountId: a.id })).body;
    expect(o.ownerId).toBe("u_rep1");
  });

  it("a rep edits their own records, not a colleague's, and a manager can edit both", async () => {
    await as("u_rep1");
    const mine = await newAccount();
    expect((await patch(mine.id)).status).toBe(200);
    await as("u_rep2");
    const r = await patch(mine.id);
    expect(r.status).toBe(403);
    expect(r.body.error.message).toMatch(/belongs to Avery Chen/);
    expect(r.body.error.details.owner).toBe("u_rep1");
    // Still readable.
    expect(
      (await call(ep.getAccount, "GET", `/api/v1/accounts/${mine.id}`, undefined, { id: mine.id }))
        .status,
    ).toBe(200);
    await as("u_mgr");
    expect((await patch(mine.id)).status).toBe(200);
    await as("u_admin");
    expect((await patch(mine.id)).status).toBe(200);
  });

  it("order edits follow the order's owner too", async () => {
    await as("u_rep1");
    const a = await newAccount();
    const o = (await call(ep.createOrder, "POST", "/api/v1/orders", { accountId: a.id })).body;
    await as("u_rep2");
    const line = await call(
      ep.addOrderLine,
      "POST",
      `/api/v1/orders/${o.id}/lines`,
      { productId: "tidewell-growth", qty: 2, termMonths: 12 },
      { id: o.id },
    );
    expect(line.status).toBe(403);
    expect(line.body.error.message).toMatch(/order belongs to Avery Chen/);
  });

  it("run as takes a person or a profile, and refuses a mismatch", async () => {
    const byUser = await as("u_rep2");
    expect(byUser.body.profile).toBe("rep");
    expect(byUser.body.user).toBe("u_rep2");
    const byProfile = await call(ep.putAccess, "PUT", "/api/v1/access", { profile: "manager" });
    expect(byProfile.body.user).toBe("u_mgr");
    const bad = await call(ep.putAccess, "PUT", "/api/v1/access", {
      user: "u_mgr",
      profile: "rep",
    });
    expect(bad.status).toBe(422);
    expect((await call(ep.putAccess, "PUT", "/api/v1/access", { user: "u_nobody" })).status).toBe(
      422,
    );
    expect((await call(ep.putAccess, "PUT", "/api/v1/access", {})).status).toBe(422);
  });

  it("example data is spread across the sellers", async () => {
    await call(ep.loadSample, "POST", "/api/v1/samples", { kind: "deals" });
    const orders = (await call(ep.listOrders, "GET", "/api/v1/orders")).body.data as {
      ownerId?: string;
    }[];
    const owners = new Set(orders.map((o) => o.ownerId));
    expect(owners.size).toBeGreaterThan(1);
    expect([...owners].every((id) => ["u_mgr", "u_rep1", "u_rep2"].includes(id!))).toBe(true);
  });

  it("reports can group by owner and run for just my records", async () => {
    await call(ep.loadSample, "POST", "/api/v1/samples", { kind: "deals" });
    const def = {
      name: "Orders by owner",
      description: "",
      folder: "Mine",
      source: "orders",
      format: "summary",
      columns: [],
      filters: [],
      logic: "all",
      dateField: null,
      range: "all",
      groups: [{ field: "owner" }],
      colGroup: null,
      measures: [{ fn: "count" }],
      detail: false,
      sort: null,
      limit: 25,
      chart: { type: "bar", measure: 0 },
    };
    const run = (scope?: string) =>
      call(ep.runAdHoc, "POST", "/api/v1/reports/run", { report: def, scope });
    const all = await run();
    expect(all.status).toBe(200);
    expect(all.body.result.groups.length).toBeGreaterThan(1);
    await as("u_rep1");
    // Sample owners are hashed from random ids, so rep1 may own none of them: give rep1 one order.
    const own = await newAccount();
    await call(ep.createOrder, "POST", "/api/v1/orders", { accountId: own.id });
    const mine = await run("mine");
    expect(mine.status).toBe(200);
    expect(mine.body.result.groups.map((r: { label: string }) => r.label)).toEqual(["Avery Chen"]);
    const dash = await call(
      ep.runDashboard,
      "POST",
      "/api/v1/dashboards/std_sales/run",
      { scope: "mine" },
      { id: "std_sales" },
    );
    expect(dash.status).toBe(200);
  });
});

describe("amendments follow the owner of the contract they amend (P1-9)", () => {
  const tr = (id: string, to: string) =>
    call(ep.transitionContract, "POST", `/api/v1/contracts/${id}/transition`, { to }, { id });
  const amend = (id: string, mode = "terms") =>
    call(ep.createAmendment, "POST", `/api/v1/contracts/${id}/amendments`, { mode }, { id });
  async function signedBy(user: string) {
    await as(user);
    const a = await newAccount();
    const o = (await call(ep.createOrder, "POST", "/api/v1/orders", { accountId: a.id })).body;
    await call(
      ep.addOrderLine,
      "POST",
      `/api/v1/orders/${o.id}/lines`,
      { productId: "pinecrest-analytics", qty: 10, termMonths: 12 },
      { id: o.id },
    );
    const c = (await call(ep.createContract, "POST", "/api/v1/contracts", { orderId: o.id })).body;
    await tr(c.id, "in_review");
    const ready = (await tr(c.id, "approved")).body;
    const signed = await call(
      ep.signContractEndpoint,
      "POST",
      `/api/v1/contracts/${c.id}/sign`,
      {
        typedName: "Pat Example",
        consent: true,
        documentHash: await hashDocument(parseDoc(ready.doc).toJSON()),
      },
      { id: c.id },
    );
    expect(signed.status).toBe(200);
    return signed.body;
  }

  it("a rep cannot amend a colleague's contract; its owner and a manager can", async () => {
    const c = await signedBy("u_rep2");
    await as("u_rep1");
    const refused = await amend(c.id);
    expect(refused.status).toBe(403);
    expect(refused.body.error.message).toMatch(/belongs to Riley Okafor/);
    await as("u_rep2");
    expect((await amend(c.id)).status).toBe(201);
  });

  it("an amendment a manager starts belongs to the contract's owner, and a colleague cannot finish it", async () => {
    const c = await signedBy("u_rep2");
    await as("u_mgr");
    const a = (await amend(c.id, "lines")).body;

    await as("u_rep1");
    const p = await call(
      ep.patchAmendment,
      "PATCH",
      `/api/v1/amendments/${a.id}`,
      { ops: [] },
      { id: a.id },
    );
    expect(p.status).toBe(403);
    expect(
      (
        await call(
          ep.createAmendmentContract,
          "POST",
          `/api/v1/amendments/${a.id}/contract`,
          undefined,
          {
            id: a.id,
          },
        )
      ).status,
    ).toBe(403);
  });

  it("an amendment contract carries the parent's owner, so only they or a manager can sign it", async () => {
    const c = await signedBy("u_rep2");
    await as("u_mgr");
    const a = (await amend(c.id, "terms")).body;
    const ac = (
      await call(ep.getContract, "GET", `/api/v1/contracts/${a.contractId}`, undefined, {
        id: a.contractId,
      })
    ).body;
    expect(ac.ownerId).toBe("u_rep2");
    await as("u_rep1");
    expect((await tr(ac.id, "in_review")).status).toBe(403);
    await as("u_rep2");
    expect((await tr(ac.id, "in_review")).status).toBe(200);
  });
});

describe("records made from a colleague's deal (P2-11)", () => {
  const draft = async (user: string, discountBps = 0) => {
    await as(user);
    const a = await newAccount();
    const o = (await call(ep.createOrder, "POST", "/api/v1/orders", { accountId: a.id })).body;
    const withLine = (
      await call(
        ep.addOrderLine,
        "POST",
        `/api/v1/orders/${o.id}/lines`,
        { productId: "pinecrest-analytics", qty: 10, termMonths: 12 },
        { id: o.id },
      )
    ).body;
    if (discountBps)
      await call(
        ep.adjustOrderLine,
        "PATCH",
        `/api/v1/orders/${o.id}/lines/${withLine.lines[0].id}`,
        { discountBps, discountReason: "Competitive" },
        { id: o.id, lineId: withLine.lines[0].id },
      );
    return o;
  };
  const generate = (orderId: string) =>
    call(ep.createContract, "POST", "/api/v1/contracts", { orderId });
  const request = (id: string) =>
    call(
      ep.decideOrderApproval,
      "POST",
      `/api/v1/orders/${id}/approval`,
      { action: "request" },
      { id },
    );

  it("only the order's owner or a manager can ask for approval", async () => {
    const o = await draft("u_rep1", 2500);
    await as("u_rep2");
    const r = await request(o.id);
    expect(r.status).toBe(403);
    expect(r.body.error.message).toMatch(/belongs to Avery Chen/);
    await as("u_rep1");
    expect((await request(o.id)).status).toBe(200);
  });

  it("a rep cannot generate a contract from a colleague's order; a manager's belongs to the owner", async () => {
    const o = await draft("u_rep1");
    await as("u_rep2");
    expect((await generate(o.id)).status).toBe(403);
    await as("u_mgr");
    const c = await generate(o.id);
    expect(c.status).toBe(201);
    expect(c.body.ownerId).toBe("u_rep1");
  });

  it("a rep cannot renew a colleague's contract; a manager's renewal belongs to the owner", async () => {
    const o = await draft("u_rep1");
    const c = (await generate(o.id)).body;
    const tr = (to: string) =>
      call(
        ep.transitionContract,
        "POST",
        `/api/v1/contracts/${c.id}/transition`,
        { to },
        {
          id: c.id,
        },
      );
    await tr("in_review");
    const ready = (await tr("approved")).body;
    expect(
      (
        await call(
          ep.signContractEndpoint,
          "POST",
          `/api/v1/contracts/${c.id}/sign`,
          {
            typedName: "Pat Example",
            consent: true,
            documentHash: await hashDocument(parseDoc(ready.doc).toJSON()),
          },
          { id: c.id },
        )
      ).status,
    ).toBe(200);
    const renew = () =>
      call(ep.startRenewal, "POST", `/api/v1/contracts/${c.id}/renewal`, {}, { id: c.id });
    await as("u_rep2");
    expect((await renew()).status).toBe(403);
    await as("u_mgr");
    const r = await renew();
    expect(r.status).toBe(201);
    expect(r.body.ownerId).toBe("u_rep1");
  });
});
