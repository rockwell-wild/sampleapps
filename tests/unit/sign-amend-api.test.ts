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
  ...(await import("@/lib/api/endpoints/bin")),
};
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");
const { docText, parseDoc } = await import("@/lib/editor/changes");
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
const get = async (id: string) =>
  (await call(ep.getContract, "GET", `/api/v1/contracts/${id}`, undefined, { id })).body;
/** Every asset, following the list's pages. */
const assetsOf = async (q = "") => {
  const out: any[] = [];
  let cursor = "";
  do {
    const sep = q ? "&" : "?";
    const page = (
      await call(
        ep.listAssets,
        "GET",
        `/api/v1/assets${q}${cursor ? `${sep}cursor=${cursor}` : ""}`,
      )
    ).body;
    out.push(...page.data);
    cursor = page.nextCursor ?? "";
  } while (cursor);
  return out;
};

describe("click to sign", () => {
  it("signs an approved contract: signature block, activation, order active, assets created", async () => {
    const { order, contract } = await approvedContract();
    const r = await sign(contract);
    expect(r.status).toBe(200);
    expect(r.body.status).toBe("active");
    expect(r.body.signature).toMatchObject({ name: "Pat Example", consent: true });
    expect(r.body.signature.documentHash).toBe(await hashOf(contract));
    expect(r.body.signature.documentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(r.body.signature.ipAddress).toMatch(/^(203\.0\.113|198\.51\.100)\./);
    expect(r.body.signature.userAgent).toContain("fictional");
    expect(r.body.history.map((h: any) => h.to).slice(-3)).toEqual([
      "approved",
      "signed",
      "active",
    ]);
    expect(r.body.audit.map((a: any) => a.type)).toEqual(
      expect.arrayContaining(["created", "status_changed", "signed", "activated"]),
    );

    const o = (
      await call(ep.getOrder, "GET", `/api/v1/orders/${order.id}`, undefined, { id: order.id })
    ).body;
    expect(o).toMatchObject({ status: "active", contractId: contract.id });

    const assets = await assetsOf(`?contractId=${contract.id}`);
    expect(assets).toHaveLength(3);
    expect(assets.map((a) => a.productId).sort()).toEqual([
      "gateway-hub",
      "pinecrest-analytics",
      "tidewell-vault",
    ]);
    const analytics = assets.find((a) => a.productId === "pinecrest-analytics");
    expect(analytics).toMatchObject({
      qty: 120,
      termMonths: 12,
      status: "active",
      netPriceMinor: expect.any(Number),
      origin: { type: "order", id: order.id },
    });
    expect(analytics.termEnd > analytics.termStart).toBe(true);
    expect(analytics.pricing.steps.length).toBeGreaterThan(1); // full trace snapshot
    expect(assets.find((a) => a.productId === "gateway-hub").termEnd).toBeNull(); // one-time: no term
    expect(assets.every((a) => /^AST-\d{4}$/.test(a.number))).toBe(true);
  });

  it("snapshots configuration for configurable products", async () => {
    const { contract } = await approvedContract([
      {
        productId: "fernvale-platform",
        qty: 120,
        termMonths: 12,
        selection: {
          edition: "pro",
          modules: ["analytics", "sso"],
          users: "m",
          support: "premium",
        },
      } as any,
    ]);
    await sign(contract);
    const [a] = await assetsOf();
    expect(a.config).toEqual({
      edition: ["pro"],
      modules: ["analytics", "sso"],
      users: ["m"],
      support: ["premium"],
    });
    expect(a.configSummary).toContain("Edition: Professional");
  });

  it("stores a drawn signature mark with its own hash and shows it in the audit", async () => {
    const { contract } = await approvedContract();
    const strokes = [
      [
        [10, 20],
        [40, 60],
        [90, 30],
      ],
      [[100, 100]],
    ];
    const r = await sign(contract, { mark: { kind: "drawn", strokes } });
    expect(r.status).toBe(200);
    expect(r.body.signature.mark).toEqual({ kind: "drawn", strokes });
    expect(r.body.signature.markHash).toMatch(/^[0-9a-f]{64}$/);
    expect(r.body.audit.at(-2).detail).toContain("drawn signature");
  });
  it("defaults to a typed mark and rejects malformed or oversize drawn marks", async () => {
    const { contract } = await approvedContract();
    for (const mark of [
      { kind: "drawn", strokes: [] },
      { kind: "drawn", strokes: [[[999, 1]]] },
      { kind: "drawn", strokes: [[[1.5, 1]]] },
      { kind: "drawn", strokes: [[[1, 1]]], svg: "<svg onload=x>" },
      { kind: "drawn", strokes: Array.from({ length: 41 }, () => [[1, 1]]) },
      { kind: "image", data: "data:image/png;base64,AAAA" },
    ]) {
      expect((await sign(contract, { mark })).status).toBe(422);
    }
    expect((await get(contract.id)).status).toBe("approved");
    const ok = await sign(contract);
    expect(ok.body.signature.mark).toEqual({ kind: "typed" });
    expect(ok.body.signature.markHash).toBeUndefined();
  });

  it("requires approval, consent, a name and the correct hash", async () => {
    const { contract } = await approvedContract();
    const draft = (
      await call(ep.createContract, "POST", "/api/v1/contracts", { orderId: "ord_zzzzzzzz" })
    ).status;
    expect(draft).toBe(404);
    expect((await sign(contract, { consent: false })).status).toBe(422);
    expect((await sign(contract, { typedName: "P" })).status).toBe(422);
    expect((await sign(contract, { documentHash: "abc" })).status).toBe(422);
    const bad = await sign(contract, { documentHash: "0".repeat(64) });
    expect(bad.status).toBe(409);
    expect(bad.body.error.code).toBe("hash_mismatch");
    expect((await get(contract.id)).status).toBe("approved"); // nothing changed
    expect(await assetsOf()).toHaveLength(0);
  });

  it("cannot sign a draft, in-review or already signed contract", async () => {
    const account = (await call(ep.createAccount, "POST", "/api/v1/accounts", {})).body;
    const order = (await call(ep.createOrder, "POST", "/api/v1/orders", { accountId: account.id }))
      .body;
    await call(ep.addOrderLine, "POST", `/api/v1/orders/${order.id}/lines`, LINES[0], {
      id: order.id,
    });
    const c = (await call(ep.createContract, "POST", "/api/v1/contracts", { orderId: order.id }))
      .body;
    expect((await sign(c)).body.error.code).toBe("not_approved");
    await tr(c.id, "in_review");
    expect((await sign(c)).body.error.code).toBe("not_approved");
    await tr(c.id, "approved");
    expect((await sign(await get(c.id))).status).toBe(200);
    expect((await sign(await get(c.id))).body.error.code).toBe("not_approved");
    expect(await assetsOf()).toHaveLength(1); // no duplicate assets
  });

  it("locks editing after signature", async () => {
    const { contract } = await approvedContract();
    await sign(contract);
    const c = await get(contract.id);
    const d = JSON.parse(JSON.stringify(c.doc));
    d.content[1].content[0].text += "!";
    const save = await call(
      ep.saveDocument,
      "PUT",
      `/api/v1/contracts/${c.id}/document`,
      { doc: d, changeMeta: {}, comments: {}, threads: {}, rev: c.rev },
      { id: c.id },
    );
    expect(save.body.error.code).toBe("locked");
    expect(
      (
        await call(
          ep.suggestEdit,
          "POST",
          `/api/v1/contracts/${c.id}/suggestions`,
          { find: "Fees are", replace: "x" },
          { id: c.id },
        )
      ).body.error.code,
    ).toBe("locked");
    expect((await tr(c.id, "in_review")).body.error.code).toBe("invalid_transition");
  });

  it("keeps a complete audit trail in order", async () => {
    const { contract } = await approvedContract();
    const s = await call(
      ep.suggestEdit,
      "POST",
      `/api/v1/contracts/${contract.id}/suggestions`,
      { find: "x", replace: "y" },
      { id: contract.id },
    );
    expect(s.status).toBe(409); // approved is read-only
    await sign(contract);
    const c = await get(contract.id);
    const types = c.audit.map((a: any) => a.type);
    expect(types[0]).toBe("created");
    expect(types.at(-2)).toBe("signed");
    expect(types.at(-1)).toBe("activated");
    const times = c.audit.map((a: any) => a.at);
    expect([...times].sort()).toEqual(times);
  });
});

describe("assets", () => {
  it("lists, filters and fetches assets; unknown id is 404", async () => {
    const { contract, order } = await approvedContract();
    await sign(contract);
    expect(await assetsOf(`?orderId=${order.id}`)).toHaveLength(3);
    expect(await assetsOf("?orderId=ord_zzzzzzzz")).toHaveLength(0);
    const [a] = await assetsOf();
    expect(
      (await call(ep.getAsset, "GET", `/api/v1/assets/${a.id}`, undefined, { id: a.id })).body.id,
    ).toBe(a.id);
    expect(
      (
        await call(ep.getAsset, "GET", "/api/v1/assets/ast_zzzzzzzz", undefined, {
          id: "ast_zzzzzzzz",
        })
      ).status,
    ).toBe(404);
  });
});

describe("the session record budget at signing (P1-7)", () => {
  async function bigOrder(nLines: number) {
    const account = (await call(ep.createAccount, "POST", "/api/v1/accounts", {})).body;
    const order = (await call(ep.createOrder, "POST", "/api/v1/orders", { accountId: account.id }))
      .body;
    for (let done = 0; done < nLines; done += 100) {
      const lines = Array.from({ length: Math.min(100, nLines - done) }, () => ({
        productId: "gateway-hub",
        qty: 1,
        termMonths: 0,
      }));
      const r = await call(
        ep.addOrderLinesBatch,
        "POST",
        `/api/v1/orders/${order.id}/lines/batch`,
        { lines },
        { id: order.id },
      );
      expect(r.status).toBe(201);
    }
    const c = (await call(ep.createContract, "POST", "/api/v1/contracts", { orderId: order.id }))
      .body;
    await tr(c.id, "in_review");
    return { order, contract: (await tr(c.id, "approved")).body };
  }
  const recordCount = async () => {
    const { getStore } = await import("@/lib/store");
    const sid = cookie.slice(4).split(".")[0]!;
    const store = getStore();
    const { KINDS } = await import("@/lib/data/records");
    let n = 0;
    for (const k of KINDS) n += await store.hlen(`s:${sid}:${k}`);
    return n;
  };

  it("refuses before writing anything when the assets would not fit", async () => {
    // account, order, contract and its first version use 4 of the 200 records: room for 196.
    const { order, contract } = await bigOrder(197);
    expect(await recordCount()).toBe(4);
    const r = await sign(contract);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("limit_reached");
    expect(r.body.error.message).toContain("needs 197 new records");
    expect(r.body.error.message).toContain("room for 196 more");
    expect(await assetsOf()).toHaveLength(0);
    expect((await get(contract.id)).status).toBe("approved");
    const o = (
      await call(ep.getOrder, "GET", `/api/v1/orders/${order.id}`, undefined, { id: order.id })
    ).body;
    expect(o.status).toBe("draft");
  });

  it("signs when the assets fit exactly, writing them all", async () => {
    const { contract } = await bigOrder(196);
    expect((await sign(contract)).status).toBe(200);
    expect(await assetsOf()).toHaveLength(196);
    expect(await recordCount()).toBe(200);
  });
});

async function activeContract() {
  const { contract, order, account } = await approvedContract();
  await sign(contract);
  return { contract: await get(contract.id), order, account };
}
const amend = (id: string, body: any) =>
  call(ep.createAmendment, "POST", `/api/v1/contracts/${id}/amendments`, body, { id });
const patch = (id: string, body: any) =>
  call(ep.patchAmendment, "PATCH", `/api/v1/amendments/${id}`, body, { id });

describe("amend contract terms (redline against the signed version)", () => {
  it("copies the signed document, goes through review and signing, and leaves the parent untouched", async () => {
    const { contract } = await activeContract();
    const a = await amend(contract.id, { mode: "terms" });
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({
      mode: "terms",
      status: "draft",
      number: "AMD-0001",
      parentContractId: contract.id,
    });
    const ac = await get(a.body.contractId);
    expect(ac).toMatchObject({
      kind: "amendment",
      parentContractId: contract.id,
      amendmentId: a.body.id,
      status: "draft",
      number: `${contract.number}-A1`,
    });
    expect(JSON.stringify(ac.doc)).toBe(JSON.stringify(contract.doc)); // identical start: edits are redlines vs signed

    // a tracked edit relative to the signed text
    const s = await call(
      ep.suggestEdit,
      "POST",
      `/api/v1/contracts/${ac.id}/suggestions`,
      { find: "Fees are non-cancellable", replace: "Fees are cancellable" },
      { id: ac.id },
    );
    expect(s.status).toBe(201);
    expect(docText(parseDoc(s.body.contract.doc), "original")).toBe(
      docText(parseDoc(contract.doc), "final"),
    );
    await call(
      ep.resolveContractChange,
      "POST",
      `/api/v1/contracts/${ac.id}/changes/${s.body.changeId}`,
      { action: "accept" },
      { id: ac.id, changeId: s.body.changeId },
    );
    await tr(ac.id, "in_review");
    const ready = (await tr(ac.id, "approved")).body;
    const signed = await sign(ready);
    expect(signed.body.status).toBe("active");

    const am = (
      await call(ep.getAmendment, "GET", `/api/v1/amendments/${a.body.id}`, undefined, {
        id: a.body.id,
      })
    ).body;
    expect(am.status).toBe("active");
    expect(am.appliedAt).toBeTruthy();
    // the signed parent is immutable and its assets are unchanged
    const parentAfter = await get(contract.id);
    expect(JSON.stringify(parentAfter.doc)).toBe(JSON.stringify(contract.doc));
    expect(await assetsOf()).toHaveLength(3);
    expect(docText(parseDoc(signed.body.doc))).toContain("Fees are cancellable");
  });

  it("only active master contracts can be amended; one open amendment at a time", async () => {
    const { contract: approved } = await approvedContract();
    expect((await amend(approved.id, { mode: "terms" })).body.error.code).toBe("not_amendable");
    await sign(approved);
    const first = await amend(approved.id, { mode: "lines" });
    expect(first.status).toBe(201);
    const second = await amend(approved.id, { mode: "terms" });
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe("amendment_in_progress");
    expect(second.body.error.details.amendmentId).toBe(first.body.id);
    expect((await amend("ctr_zzzzzzzz", { mode: "terms" })).status).toBe(404);
    expect((await amend(approved.id, { mode: "bogus" })).status).toBe(422);
  });
});

describe("amend line items (assets ledger, delta, proration, sign)", () => {
  it("a quantity change on a discounted asset keeps the negotiated discount (P0-4)", async () => {
    const { contract: approved, order } = await approvedContract([
      { productId: "pinecrest-analytics", qty: 100, termMonths: 12 },
    ]);
    // Price the deal at 15% off: delete the contract, discount the line, generate and approve again.
    await call(ep.deleteContractEndpoint, "DELETE", `/api/v1/contracts/${approved.id}`, undefined, {
      id: approved.id,
    });
    const line = (
      await call(ep.getOrder, "GET", `/api/v1/orders/${order.id}`, undefined, { id: order.id })
    ).body.lines[0];
    const adj = await call(
      ep.adjustOrderLine,
      "PATCH",
      `/api/v1/orders/${order.id}/lines/${line.id}`,
      { discountBps: 1500, discountReason: "Competitive deal" },
      { id: order.id, lineId: line.id },
    );
    expect(adj.status).toBe(200);
    const c = (await call(ep.createContract, "POST", "/api/v1/contracts", { orderId: order.id }))
      .body;
    await tr(c.id, "in_review");
    expect((await sign((await tr(c.id, "approved")).body)).status).toBe(200);

    const [asset] = await assetsOf();
    expect(asset.adjust).toMatchObject({ discountBps: 1500 });
    expect(asset.priceAsOf).toBe(line.asOf);
    const a = (await amend(c.id, { mode: "lines" })).body;
    const r = await patch(a.id, { ops: [{ op: "changeQty", assetId: asset.id, qty: 101 }] });
    expect(r.status).toBe(200);
    const oneSeatFullTerm = asset.netPriceMinor / 100;
    expect(r.body.delta.totalMinor).toBeGreaterThan(0);
    expect(r.body.delta.totalMinor).toBeLessThanOrEqual(Math.ceil(oneSeatFullTerm));
  });

  async function linesAmendment(effectiveDate?: string) {
    const { contract } = await activeContract();
    const a = (await amend(contract.id, { mode: "lines", effectiveDate })).body;
    const assets = await assetsOf();
    return { contract, a, assets, by: (pid: string) => assets.find((x) => x.productId === pid) };
  }

  it("computes a prorated delta server-side and stores it", async () => {
    const { a, by, assets } = await linesAmendment();
    const analytics = by("pinecrest-analytics");
    const r = await patch(a.id, {
      ops: [
        { op: "changeQty", assetId: analytics.id, qty: 150 },
        { op: "add", productId: "pinecrest-workflow", qty: 10, termMonths: 12, coTerm: true },
        { op: "changeQty", assetId: by("gateway-hub").id, qty: 4 },
      ],
    });
    expect(r.status).toBe(200);
    expect(r.body.delta.changed).toHaveLength(2);
    expect(r.body.delta.added).toHaveLength(1);
    expect(r.body.delta.totalMinor).toBe(
      [...r.body.delta.added, ...r.body.delta.changed].reduce(
        (s: number, l: any) => s + l.deltaMinor,
        0,
      ),
    );
    expect(r.body.delta.coTermEnd).toBe(
      assets
        .map((x) => x.termEnd)
        .filter(Boolean)
        .sort()
        .at(-1),
    );
    const hw = r.body.delta.changed.find((l: any) => l.productName === "Gateway Hub");
    expect(hw.deltaMinor).toBe(2 * 115_000); // one-time, unprorated: +2 units at $1,150
    expect(hw.proration).toBeNull();
  });

  it("rejects invalid changes with every reason, and non-lines amendments", async () => {
    const { a, by } = await linesAmendment();
    const r = await patch(a.id, {
      ops: [
        { op: "remove", assetId: by("gateway-hub").id },
        { op: "remove", assetId: "ast_zzzzzzzz" },
      ],
    });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe("invalid_amendment");
    expect(r.body.error.details.errors).toHaveLength(2);
    expect((await patch(a.id, { ops: [{ op: "bogus" }] })).status).toBe(422);
    expect((await patch(a.id, { effectiveDate: "2026-13-45" })).status).toBe(422);
    expect((await patch(a.id, { ops: [], rev: 99 })).body.error.code).toBe("conflict");
  });

  it("the effective date falls within the contract term (P2-7)", async () => {
    const { a, by, assets } = await linesAmendment();
    const start = assets.map((x) => x.termStart).sort()[0]!;
    const end = assets
      .map((x) => x.termEnd)
      .filter(Boolean)
      .sort()
      .at(-1)!;
    const ops = [
      { op: "add", productId: "pinecrest-workflow", qty: 10, termMonths: 12, coTerm: true },
      { op: "changeQty", assetId: by("pinecrest-analytics").id, qty: 150 },
    ];
    for (const [effectiveDate, msg] of [
      ["2020-01-01", `before the contract took effect on ${start}`],
      [end, `before the contract term ends on ${end}`],
      ["2099-01-01", `before the contract term ends on ${end}`],
    ] as const) {
      const r = await patch(a.id, { ops, effectiveDate });
      expect(r.status, effectiveDate).toBe(422);
      expect(r.body.error.details.errors, effectiveDate).toEqual([expect.stringContaining(msg)]);
    }
    expect((await patch(a.id, { ops, effectiveDate: start })).status).toBe(200);
  });

  it("a new amendment cannot start outside the contract term (P2-7)", async () => {
    const { contract } = await activeContract();
    const r = await amend(contract.id, { mode: "terms", effectiveDate: "2020-01-01" });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe("invalid_amendment");
    expect((await amend(contract.id, { mode: "terms" })).status).toBe(201);
  });

  it("generates an amendment document listing the changes, then applies them on signature", async () => {
    const { contract, a, by } = await linesAmendment();
    const analytics = by("pinecrest-analytics");
    const vault = by("tidewell-vault");
    const hw = by("gateway-hub");
    await patch(a.id, {
      ops: [
        { op: "changeQty", assetId: analytics.id, qty: 150 },
        { op: "remove", assetId: vault.id },
        { op: "changeQty", assetId: hw.id, qty: 5 },
        { op: "add", productId: "pinecrest-workflow", qty: 10, termMonths: 12, coTerm: true },
      ],
    });
    const gen = await call(
      ep.createAmendmentContract,
      "POST",
      `/api/v1/amendments/${a.id}/contract`,
      undefined,
      { id: a.id },
    );
    expect(gen.status).toBe(201);
    const ac = gen.body.contract;
    expect(ac).toMatchObject({
      kind: "amendment",
      status: "draft",
      parentContractId: contract.id,
      amendmentId: a.id,
    });
    const text = docText(parseDoc(ac.doc));
    expect(text).toContain(`Amendment ${a.number}`);
    expect(text).toContain("Items added");
    expect(text).toContain("Items removed");
    expect(text).toContain("Items changed");
    expect(text).toContain("Co-term: items added by this Amendment end on");
    expect(text).toContain("Pinecrest Workflow Seat");
    expect(
      (
        await call(
          ep.createAmendmentContract,
          "POST",
          `/api/v1/amendments/${a.id}/contract`,
          undefined,
          { id: a.id },
        )
      ).body.error.code,
    ).toBe("contract_exists");
    expect((await patch(a.id, { ops: [] })).body.error.code).toBe("locked");

    // review and sign the amendment
    await tr(ac.id, "in_review");
    const ready = (await tr(ac.id, "approved")).body;
    expect((await sign(ready)).status).toBe(200);

    const after = await assetsOf();
    const find = (id: string) => after.find((x) => x.id === id);
    expect(find(analytics.id)).toMatchObject({ qty: 150, status: "active" });
    expect(find(analytics.id).netPriceMinor).toBeGreaterThan(analytics.netPriceMinor);
    expect(find(analytics.id).revisions).toHaveLength(1);
    expect(find(analytics.id).revisions[0]).toMatchObject({
      amendmentId: a.id,
      qtyBefore: 120,
      qtyAfter: 150,
    });
    expect(find(vault.id)).toMatchObject({ status: "removed" });
    expect(find(hw.id).qty).toBe(5);
    const added = after.find((x) => x.productId === "pinecrest-workflow");
    expect(added).toMatchObject({
      qty: 10,
      origin: { type: "amendment", id: a.id },
      status: "active",
    });
    // co-termed to the latest recurring end in the ledger (the 36-month vault), not its own 12 months
    expect(added.termEnd).toBe(vault.termEnd);
    expect(added.termEnd > analytics.termEnd).toBe(true);
    expect(after).toHaveLength(4);

    const am = (
      await call(ep.getAmendment, "GET", `/api/v1/amendments/${a.id}`, undefined, { id: a.id })
    ).body;
    expect(am.status).toBe("active");

    // a second amendment can now start and sees the updated ledger
    const second = await amend(contract.id, { mode: "lines" });
    expect(second.status).toBe(201);
    expect(second.body.number).toBe("AMD-0002");
    const stale = await patch(second.body.id, { ops: [{ op: "remove", assetId: vault.id }] });
    expect(stale.status).toBe(422); // already removed
  });

  it("a co-termed add removed the same day credits exactly what it charged (P1-6)", async () => {
    const { contract, a } = await linesAmendment();
    async function signAmendment(id: string) {
      const gen = await call(
        ep.createAmendmentContract,
        "POST",
        `/api/v1/amendments/${id}/contract`,
        undefined,
        { id },
      );
      await tr(gen.body.contract.id, "in_review");
      expect((await sign((await tr(gen.body.contract.id, "approved")).body)).status).toBe(200);
    }
    const add = await patch(a.id, {
      ops: [{ op: "add", productId: "pinecrest-workflow", qty: 10, termMonths: 12, coTerm: true }],
    });
    const charged = add.body.delta.totalMinor;
    expect(charged).toBeGreaterThan(0);
    await signAmendment(a.id);

    const added = (await assetsOf()).find((x) => x.productId === "pinecrest-workflow");
    // The ledger holds what the co-termed period costs, not the 12-month price.
    expect(added.netPriceMinor).toBe(charged);
    expect(added.netBasisDays).toBe(365);

    const b = (await amend(contract.id, { mode: "lines" })).body;
    const rm = await patch(b.id, { ops: [{ op: "remove", assetId: added.id }] });
    expect(rm.status).toBe(200);
    expect(rm.body.delta.totalMinor).toBe(-charged);
  });

  it("cannot create an empty amendment contract", async () => {
    const { a } = await linesAmendment();
    expect(
      (
        await call(
          ep.createAmendmentContract,
          "POST",
          `/api/v1/amendments/${a.id}/contract`,
          undefined,
          { id: a.id },
        )
      ).body.error.code,
    ).toBe("no_changes");
  });
});

describe("sample history seed", () => {
  const seed = (body: any = { withSampleHistory: true }) =>
    call(ep.createAccount, "POST", "/api/v1/accounts", body);

  it("creates a prior customer with a signed, active contract and assets, once per session", async () => {
    const mine = (await seed()).body;
    const accounts = (await call(ep.listAccounts, "GET", "/api/v1/accounts")).body.data;
    expect(accounts).toHaveLength(2);
    expect(accounts.at(-1).id).toBe(mine.id); // the visitor's own account sorts last
    expect(accounts[0].customerType).toBe("existing");

    const [order] = (await call(ep.listOrders, "GET", "/api/v1/orders")).body.data;
    expect(order).toMatchObject({ number: "ORD-0001", status: "active" });
    expect(order.lineCount).toBe(4);
    const [c] = (await call(ep.listContracts, "GET", "/api/v1/contracts")).body.data;
    expect(c).toMatchObject({ number: "CTR-0001", status: "active", kind: "master" });
    const full = await get(c.id);
    expect(full.signature.documentHash).toBe(await hashOf(full));
    expect(full.history.map((h: any) => h.to)).toEqual([
      "draft",
      "in_review",
      "approved",
      "signed",
      "active",
    ]);

    const assets = await assetsOf();
    expect(assets).toHaveLength(4);
    // five months into the term: recurring assets are part-way through
    const recurring = assets.filter((a) => a.termEnd);
    expect(recurring.length).toBe(3);
    for (const a of recurring)
      expect(a.termStart < new Date().toISOString().slice(0, 10)).toBe(true);

    // a second sample request does not duplicate anything
    await seed();
    expect(await assetsOf()).toHaveLength(4);
    expect((await call(ep.listContracts, "GET", "/api/v1/contracts")).body.data).toHaveLength(1);
  });

  it("is off by default (explicit flag only) and amendments on seeded data are really prorated", async () => {
    await seed({});
    expect(await assetsOf()).toHaveLength(0);
    await seed();
    const [c] = (await call(ep.listContracts, "GET", "/api/v1/contracts")).body.data;
    const a = (await amend(c.id, { mode: "lines" })).body;
    const analytics = (await assetsOf()).find((x) => x.productId === "pinecrest-analytics");
    const r = await patch(a.id, { ops: [{ op: "remove", assetId: analytics.id }] });
    const line = r.body.delta.removed[0];
    expect(line.proration.remainingDays).toBeGreaterThan(0);
    expect(line.proration.remainingDays).toBeLessThan(line.proration.totalDays);
    expect(line.deltaMinor).toBeLessThan(0);
    expect(line.deltaMinor).toBeGreaterThan(-analytics.netPriceMinor);
  });
});

describe("related records across the chain", () => {
  it("links account, order, contract, assets and amendments in every direction", async () => {
    const { contract, order, account } = await activeContract();
    const a = (await amend(contract.id, { mode: "lines" })).body;
    const [asset] = await assetsOf();
    await patch(a.id, { ops: [{ op: "changeQty", assetId: asset.id, qty: asset.qty + 1 }] }).catch(
      () => undefined,
    );
    const rel = async (type: string, id: string) =>
      (await call(ep.listRelated, "GET", `/api/v1/related?type=${type}&id=${id}`)).body
        .data as any[];
    const kinds = (items: any[]) => [...new Set(items.map((i) => i.type))].sort();
    expect(kinds(await rel("account", account.id))).toEqual([
      "amendment",
      "asset",
      "contract",
      "order",
    ]);
    expect(kinds(await rel("order", order.id))).toEqual([
      "account",
      "amendment",
      "asset",
      "contract",
    ]);
    expect(kinds(await rel("contract", contract.id))).toEqual([
      "account",
      "amendment",
      "asset",
      "order",
    ]);
    expect(kinds(await rel("asset", asset.id))).toEqual(["account", "contract", "order"]);
    expect(kinds(await rel("amendment", a.id))).toEqual(["account", "contract", "order"]);
    expect((await rel("contract", contract.id)).find((i) => i.type === "amendment").relation).toBe(
      "Amended by",
    );
    expect(
      (await call(ep.listRelated, "GET", "/api/v1/related?type=asset&id=ast_zzzzzzzz")).status,
    ).toBe(404);
  });
});
