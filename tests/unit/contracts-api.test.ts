import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));

const { toRoute } = await import("@/lib/api/endpoint");
const ep = {
  ...(await import("@/lib/api/endpoints/accounts")),
  ...(await import("@/lib/api/endpoints/orders")),
  ...(await import("@/lib/api/endpoints/contracts")),
  ...(await import("@/lib/api/endpoints/related")),
};
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");
const { docText, listChanges, parseDoc } = await import("@/lib/editor/changes");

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
  headers: Record<string, string> = {},
) {
  const res = await toRoute(endpoint)(
    new Request(`http://localhost${url}`, {
      method,
      headers: { cookie, "content-type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { params: Promise.resolve(params) },
  );
  return { status: res.status, body: (await res.json()) as any };
}

async function orderWithLines(
  lines: Array<{ productId: string; qty: number; termMonths: number; selection?: any }> = [
    { productId: "marlowe-care", qty: 250, termMonths: 12 },
  ],
) {
  const a = (await call(ep.createAccount, "POST", "/api/v1/accounts", {})).body;
  const o = (await call(ep.createOrder, "POST", "/api/v1/orders", { accountId: a.id })).body;
  for (const l of lines)
    await call(ep.addOrderLine, "POST", `/api/v1/orders/${o.id}/lines`, l, { id: o.id });
  return { account: a, order: o };
}
const newContract = async (orderId: string) =>
  call(ep.createContract, "POST", "/api/v1/contracts", { orderId });
const get = async (id: string) =>
  (await call(ep.getContract, "GET", `/api/v1/contracts/${id}`, undefined, { id })).body;
const save = (c: any, over: any = {}) =>
  call(
    ep.saveDocument,
    "PUT",
    `/api/v1/contracts/${c.id}/document`,
    {
      doc: c.doc,
      changeMeta: c.changeMeta,
      comments: c.comments,
      threads: c.threads,
      rev: c.rev,
      ...over,
    },
    { id: c.id },
  );
const suggest = (id: string, body: any, headers: Record<string, string> = {}) =>
  call(ep.suggestEdit, "POST", `/api/v1/contracts/${id}/suggestions`, body, { id }, headers);
const transition = (id: string, to: string) =>
  call(ep.transitionContract, "POST", `/api/v1/contracts/${id}/transition`, { to }, { id });

describe("contract generation", () => {
  it("generates a draft contract with version 1 from an order with lines", async () => {
    const { order } = await orderWithLines();
    const r = await newContract(order.id);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({
      number: "CTR-0001",
      status: "draft",
      version: 1,
      kind: "master",
      orderId: order.id,
    });
    expect(r.body.versions).toHaveLength(1);
    expect(docText(parseDoc(r.body.doc))).toContain("Master Services Agreement");
    expect(docText(parseDoc(r.body.doc))).toContain("Marlowe Care Plan");
  });

  it("inserts chosen optional terms and rejects unknown term ids", async () => {
    const { order } = await orderWithLines();
    const bad = await call(ep.createContract, "POST", "/api/v1/contracts", {
      orderId: order.id,
      terms: ["nope"],
    });
    expect(bad.status).toBe(422);
    const ok = await call(ep.createContract, "POST", "/api/v1/contracts", {
      orderId: order.id,
      terms: ["sla", "insurance"],
    });
    expect(ok.status).toBe(201);
    const text = docText(parseDoc(ok.body.doc));
    expect(text).toContain("Service Levels");
    expect(text).toContain("Insurance");
  });

  it("refuses empty orders, unknown orders and duplicates (pointing at the existing contract)", async () => {
    const { order: empty } = await orderWithLines([]);
    expect((await newContract(empty.id)).body.error.code).toBe("order_empty");
    expect((await newContract("ord_zzzzzzzz")).status).toBe(404);
    const { order } = await orderWithLines();
    const first = await newContract(order.id);
    const dup = await newContract(order.id);
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("contract_exists");
    expect(dup.body.error.details.contractId).toBe(first.body.id);
  });

  it("is isolated per session", async () => {
    const { order } = await orderWithLines();
    const c = (await newContract(order.id)).body;
    cookie = `sid=${await signSessionId(newSessionId(), "s".repeat(40))}`;
    expect(
      (await call(ep.getContract, "GET", `/api/v1/contracts/${c.id}`, undefined, { id: c.id }))
        .status,
    ).toBe(404);
  });
});

describe("saving versions", () => {
  it("creates a version per save, skips no-op saves, and enforces rev", async () => {
    const { order } = await orderWithLines();
    const c = (await newContract(order.id)).body;
    expect((await save(c)).body.version).toBe(1); // unchanged: no new version

    const edited = JSON.parse(JSON.stringify(c.doc));
    edited.content[1].content[0].text += " (reviewed)";
    const s1 = await save(c, { doc: edited, note: "First edit" });
    expect(s1.status).toBe(200);
    expect(s1.body.version).toBe(2);
    expect(s1.body.versions.at(-1)).toMatchObject({ n: 2, note: "First edit", author: "You" });
    expect(s1.body.rev).toBe(c.rev + 1);

    // stale rev
    expect((await save(c, { doc: edited })).status).toBe(409);

    // version snapshots are retrievable and immutable
    const v1 = await call(
      ep.getContractVersion,
      "GET",
      `/api/v1/contracts/${c.id}/versions/1`,
      undefined,
      { id: c.id, n: "1" },
    );
    const v2 = await call(
      ep.getContractVersion,
      "GET",
      `/api/v1/contracts/${c.id}/versions/2`,
      undefined,
      { id: c.id, n: "2" },
    );
    expect(docText(parseDoc(v1.body.doc))).not.toContain("(reviewed)");
    expect(docText(parseDoc(v2.body.doc))).toContain("(reviewed)");
    expect(
      (
        await call(
          ep.getContractVersion,
          "GET",
          `/api/v1/contracts/${c.id}/versions/9`,
          undefined,
          { id: c.id, n: "9" },
        )
      ).status,
    ).toBe(404);
  });

  it("rejects invalid documents (unknown nodes, links, images) and oversize bodies", async () => {
    const { order } = await orderWithLines();
    const c = (await newContract(order.id)).body;
    for (const bad of [
      { type: "doc", content: [{ type: "image", attrs: { src: "http://x" } }] },
      {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              {
                type: "text",
                text: "x",
                marks: [{ type: "link", attrs: { href: "javascript:1" } }],
              },
            ],
          },
        ],
      },
      { type: "doc", content: [] },
    ]) {
      expect((await save(c, { doc: bad })).status).toBe(422);
    }
    const huge = {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "x".repeat(300_000) }] }],
    };
    expect((await save(c, { doc: huge })).status).toBe(413);
  });

  it("drops comment threads without an anchor and reply threads without a change", async () => {
    const { order } = await orderWithLines();
    const c = (await newContract(order.id)).body;
    const edited = JSON.parse(JSON.stringify(c.doc));
    edited.content[1].content[0].text += "!";
    const thread = {
      id: "k1",
      author: "You",
      authorKind: "user",
      createdAt: "2026-12-02T00:00:00Z",
      body: "orphan",
      resolved: false,
      replies: [],
    };
    const s = await save(c, {
      doc: edited,
      comments: { k1: thread },
      threads: {
        c_nope: [{ id: "r1", author: "You", authorKind: "user", createdAt: "x", body: "hi" }],
      },
    });
    expect(s.body.comments).toEqual({});
    expect(s.body.threads).toEqual({});
  });

  it("caps versions", async () => {
    const { order } = await orderWithLines();
    let c = (await newContract(order.id)).body;
    for (let i = 0; i < 19; i++) {
      const d = JSON.parse(JSON.stringify(c.doc));
      d.content[1].content[0].text += ".";
      __resetMemoryLimiter();
      c = (await save(c, { doc: d })).body;
    }
    expect(c.versions).toHaveLength(20);
    const d = JSON.parse(JSON.stringify(c.doc));
    d.content[1].content[0].text += "!";
    __resetMemoryLimiter();
    expect((await save(c, { doc: d })).body.error.code).toBe("limit_reached");
  });
});

describe("state machine", () => {
  it("walks draft > in_review > approved and records history", async () => {
    const { order } = await orderWithLines();
    const c = (await newContract(order.id)).body;
    expect((await transition(c.id, "approved")).body.error.code).toBe("invalid_transition");
    expect((await transition(c.id, "in_review")).body.status).toBe("in_review");
    expect((await transition(c.id, "draft")).body.status).toBe("draft");
    await transition(c.id, "in_review");
    const approved = await transition(c.id, "approved");
    expect(approved.body.status).toBe("approved");
    expect(approved.body.history.map((h: any) => h.to)).toEqual([
      "draft",
      "in_review",
      "draft",
      "in_review",
      "approved",
    ]);
    expect((await transition(c.id, "in_review")).body.status).toBe("in_review"); // reopen
  });

  it("cannot reach signed or active through the generic transition", async () => {
    const { order } = await orderWithLines();
    const c = (await newContract(order.id)).body;
    expect((await transition(c.id, "signed")).status).toBe(422);
    expect((await transition(c.id, "active")).status).toBe(422);
  });

  it("blocks approval while tracked changes are pending", async () => {
    const { order } = await orderWithLines();
    const c = (await newContract(order.id)).body;
    await transition(c.id, "in_review");
    const s = await suggest(c.id, {
      find: "Fees are non-cancellable",
      replace: "Fees are cancellable",
    });
    expect(s.status).toBe(201);
    const blocked = await transition(c.id, "approved");
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe("pending_changes");
    expect(blocked.body.error.details.pending).toBe(1);
    await call(
      ep.resolveContractChange,
      "POST",
      `/api/v1/contracts/${c.id}/changes/${s.body.changeId}`,
      { action: "accept" },
      { id: c.id, changeId: s.body.changeId },
    );
    expect((await transition(c.id, "approved")).body.status).toBe("approved");
  });

  it("locks editing once approved", async () => {
    const { order } = await orderWithLines();
    const c0 = (await newContract(order.id)).body;
    await transition(c0.id, "in_review");
    await transition(c0.id, "approved");
    const c = await get(c0.id);
    const d = JSON.parse(JSON.stringify(c.doc));
    d.content[1].content[0].text += "!";
    expect((await save(c, { doc: d })).body.error.code).toBe("locked");
    expect((await suggest(c.id, { find: "Fees are", replace: "x" })).body.error.code).toBe(
      "locked",
    );
  });
});

describe("server-side tracked edits (the chatbot path)", () => {
  it("attributes UI edits to You and chatbot edits to Assistant, with a version each", async () => {
    const { order } = await orderWithLines();
    const c = (await newContract(order.id)).body;
    const ui = await suggest(c.id, {
      find: "Fees are non-cancellable",
      replace: "Fees are cancellable",
    });
    expect(ui.status).toBe(201);
    expect(ui.body.contract.changeMeta[ui.body.changeId]).toMatchObject({
      author: "You",
      authorKind: "user",
    });

    const bot = await suggest(
      c.id,
      { find: "Each party will protect", replace: "Each party shall protect" },
      { "x-api-source": "chatbot" },
    );
    expect(bot.body.contract.changeMeta[bot.body.changeId]).toMatchObject({
      author: "Assistant",
      authorKind: "assistant",
    });
    expect(bot.body.contract.version).toBe(3);

    const after = parseDoc(bot.body.contract.doc);
    expect(listChanges(after)).toHaveLength(2);
    expect(docText(after, "final")).toContain("Fees are cancellable");
    expect(docText(after, "original")).toContain("Fees are non-cancellable");
  });

  it("explains missing and ambiguous matches", async () => {
    const { order } = await orderWithLines();
    const c = (await newContract(order.id)).body;
    expect((await suggest(c.id, { find: "zzz-not-there", replace: "x" })).body.error.code).toBe(
      "edit_not_found",
    );
    const amb = await suggest(c.id, { find: "Agreement", replace: "Contract" });
    expect(amb.status).toBe(409);
    expect(amb.body.error.code).toBe("edit_ambiguous");
    expect((await suggest(c.id, { find: "", replace: "x" })).status).toBe(422);
  });

  it("accept and reject resolve a change, drop its thread and record versions", async () => {
    const { order } = await orderWithLines();
    const c = (await newContract(order.id)).body;
    const s = await suggest(c.id, {
      find: "Fees are non-cancellable",
      replace: "Fees are cancellable",
    });
    const resolve = (action: string) =>
      call(
        ep.resolveContractChange,
        "POST",
        `/api/v1/contracts/${c.id}/changes/${s.body.changeId}`,
        { action },
        { id: c.id, changeId: s.body.changeId },
      );
    const rejected = await resolve("reject");
    expect(docText(parseDoc(rejected.body.doc))).toContain("Fees are non-cancellable");
    expect(listChanges(parseDoc(rejected.body.doc))).toHaveLength(0);
    expect(Object.keys(rejected.body.changeMeta)).toHaveLength(0);
    expect((await resolve("accept")).status).toBe(404); // already resolved
  });
});

describe("related records", () => {
  it("cross-links account, order and contract", async () => {
    const { account, order } = await orderWithLines();
    const c = (await newContract(order.id)).body;
    const rel = async (type: string, id: string) =>
      (await call(ep.listRelated, "GET", `/api/v1/related?type=${type}&id=${id}`)).body.data;
    expect((await rel("account", account.id)).map((r: any) => `${r.type}:${r.label}`)).toEqual([
      `order:${order.number}`,
      `contract:${c.number}`,
    ]);
    expect((await rel("order", order.id)).map((r: any) => r.type)).toEqual(["account", "contract"]);
    expect((await rel("contract", c.id)).map((r: any) => r.type)).toEqual(["order", "account"]);
    expect((await rel("contract", c.id))[0].href).toBe(`/quote-to-cash/orders/${order.id}`);
    expect(
      (await call(ep.listRelated, "GET", "/api/v1/related?type=contract&id=ctr_zzzzzzzz")).status,
    ).toBe(404);
    expect(
      (await call(ep.listRelated, "GET", "/api/v1/related?type=bogus&id=ctr_zzzzzzzz")).status,
    ).toBe(422);
  });
});

describe("normalization", () => {
  it("a freshly generated contract round-trips unchanged: saving it as-is creates no version", async () => {
    const { order } = await orderWithLines();
    const c = (await newContract(order.id)).body;
    const roundTripped = parseDoc(c.doc).toJSON();
    expect(JSON.stringify(roundTripped)).toBe(JSON.stringify(c.doc));
    const s = await save(c, { doc: roundTripped });
    expect(s.body.version).toBe(1);
    expect(s.body.rev).toBe(c.rev);
  });
});
