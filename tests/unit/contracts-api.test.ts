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

const invite = (c: any, body: any) =>
  call(ep.inviteReviewer, "POST", `/api/v1/contracts/${c.id}/invites`, body, { id: c.id });

describe("review invites", () => {
  async function draft() {
    const { order } = await orderWithLines();
    return (await newContract(order.id)).body;
  }
  it("records the invite, moves a draft into review and audits it", async () => {
    const c = await draft();
    const r = await invite(c, {
      name: "Rae Reviewer",
      email: "Rae@Example.com",
      message: "Please look",
    });
    expect(r.status).toBe(201);
    expect(r.body.status).toBe("in_review");
    expect(r.body.reviewers).toHaveLength(1);
    expect(r.body.reviewers[0]).toMatchObject({
      name: "Rae Reviewer",
      email: "rae@example.com",
      message: "Please look",
      status: "invited",
    });
    expect(r.body.reviewers[0].id).toMatch(/^rev_[a-z0-9]{8}$/);
    expect(r.body.history.at(-1)).toMatchObject({ from: "draft", to: "in_review" });
    expect(r.body.audit.map((a: any) => a.type)).toContain("reviewer_invited");
    // a second reviewer does not change the status again
    const r2 = await invite(r.body, { name: "Sam Second", email: "sam@example.com" });
    expect(r2.body.reviewers).toHaveLength(2);
    expect(r2.body.history).toHaveLength(r.body.history.length);
  });
  it("validates input, refuses duplicates, the eleventh reviewer and invites after approval", async () => {
    const c = await draft();
    expect((await invite(c, { name: "R", email: "rae@example.com" })).status).toBe(422);
    expect((await invite(c, { name: "Rae", email: "not-an-email" })).status).toBe(422);
    expect((await invite(c, { name: "Rae", email: "a@example.com", extra: 1 })).status).toBe(422);
    expect(
      (await invite(c, { name: "Rae", email: "a@example.com", message: "x".repeat(501) })).status,
    ).toBe(422);
    await invite(c, { name: "Rae", email: "a@example.com" });
    const dup = await invite(c, { name: "Rae Again", email: "A@example.com" });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("already_invited");
    for (let i = 0; i < 9; i++)
      await invite(c, { name: `Person ${i}`, email: `p${i}@example.com` });
    const over = await invite(c, { name: "Too Many", email: "z@example.com" });
    expect(over.status).toBe(409);
    expect(over.body.error.code).toBe("limit_reached");
    await transition(c.id, "approved");
    expect((await invite(c, { name: "Late One", email: "late@example.com" })).status).toBe(409);
  });
  it("lets an invited reviewer approve under their own name; unknown reviewers are refused", async () => {
    const c = await draft();
    const r = (await invite(c, { name: "Rae Reviewer", email: "rae@example.com" })).body;
    const id = r.reviewers[0].id;
    const bad = await call(
      ep.transitionContract,
      "POST",
      `/api/v1/contracts/${c.id}/transition`,
      { to: "approved", reviewerId: "rev_zzzzzzzz" },
      { id: c.id },
    );
    expect(bad.status).toBe(404);
    const ok = await call(
      ep.transitionContract,
      "POST",
      `/api/v1/contracts/${c.id}/transition`,
      { to: "approved", reviewerId: id },
      { id: c.id },
    );
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe("approved");
    expect(ok.body.history.at(-1).by).toBe("Rae Reviewer");
    expect(ok.body.reviewers[0].status).toBe("approved");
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

  it("lets a standard draft go straight to approved, and says so in the audit log", async () => {
    const { order } = await orderWithLines();
    const c = (await newContract(order.id)).body;
    const approved = await transition(c.id, "approved");
    expect(approved.status).toBe(200);
    expect(approved.body.status).toBe("approved");
    expect(approved.body.history.map((h: any) => h.to)).toEqual(["draft", "approved"]);
    expect(approved.body.audit.at(-1).detail).toMatch(/Approval not required/);
  });

  it("requires review first when the approval rule says so, with the reasons", async () => {
    const { order } = await orderWithLines();
    const lineId = (
      await call(ep.getOrder, "GET", `/api/v1/orders/${order.id}`, undefined, { id: order.id })
    ).body.lines[0].id;
    await call(
      ep.adjustOrderLine,
      "PATCH",
      `/api/v1/orders/${order.id}/lines/${lineId}`,
      { discountBps: 1200 },
      { id: order.id, lineId },
    );
    const c = (await newContract(order.id)).body;
    const rule = await call(
      ep.getContractApproval,
      "GET",
      `/api/v1/contracts/${c.id}/approval`,
      undefined,
      {
        id: c.id,
      },
    );
    expect(rule.body.required).toBe(true);
    expect(rule.body.reasons[0]).toMatch(/discount of 10% or more/);

    const refused = await transition(c.id, "approved");
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe("approval_required");
    expect(refused.body.error.details.reasons).toEqual(rule.body.reasons);
    expect((await get(c.id)).status).toBe("draft");

    // the path that always works: review, then approve
    expect((await transition(c.id, "in_review")).body.status).toBe("in_review");
    expect((await transition(c.id, "approved")).body.status).toBe("approved");
  });

  it("reports a standard contract as not needing approval", async () => {
    const { order } = await orderWithLines();
    const c = (await newContract(order.id)).body;
    const rule = await call(
      ep.getContractApproval,
      "GET",
      `/api/v1/contracts/${c.id}/approval`,
      undefined,
      {
        id: c.id,
      },
    );
    expect(rule.body).toEqual({ required: false, reasons: [] });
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

describe("audit and status history stay bounded (review finding P3-7)", () => {
  it("draft and in_review alternating 80 times caps both lists and keeps the creation event", async () => {
    const { MAX_AUDIT, MAX_STATUS_HISTORY } = await import("@/lib/contracts/trail");
    const { order } = await orderWithLines();
    const c = (await newContract(order.id)).body;
    let last: any;
    for (let i = 0; i < 80; i++) {
      __resetMemoryLimiter();
      expect((await transition(c.id, "in_review")).status).toBe(200);
      last = await transition(c.id, "draft");
      expect(last.status).toBe(200);
    }
    expect(last.body.audit.length).toBe(MAX_AUDIT);
    expect(last.body.history.length).toBe(MAX_STATUS_HISTORY);
    expect(last.body.audit[0].type).toBe("created");
    expect(last.body.history[0].from).toBeNull();
    // the newest entries are the ones kept
    expect(last.body.history.at(-1)).toMatchObject({ from: "in_review", to: "draft" });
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

    // A browser cannot claim to be the assistant (review finding P3-6): the header is ignored.
    const spoof = await suggest(
      c.id,
      { find: "in a professional manner", replace: "in a workmanlike manner" },
      { "x-api-source": "chatbot" },
    );
    expect(spoof.status).toBe(201);
    expect(spoof.body.contract.changeMeta[spoof.body.changeId]).toMatchObject({
      author: "You",
      authorKind: "user",
    });
    // The assistant's own path runs in process, through invoke.
    const { invoke } = await import("@/lib/api/endpoint");
    const { getStore } = await import("@/lib/store");
    const sid = cookie.slice(4).split(".")[0]!;
    const bot = (
      await invoke(
        ep.suggestEdit,
        { requestId: "r-bot", sid, ip: "203.0.113.5", store: getStore(), params: { id: c.id } },
        { find: "Each party will protect", replace: "Each party shall protect" },
      )
    ).result.body as any;
    expect(bot.contract.changeMeta[bot.changeId]).toMatchObject({
      author: "Assistant",
      authorKind: "assistant",
    });

    const after = parseDoc(bot.contract.doc);
    expect(listChanges(after)).toHaveLength(3);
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
