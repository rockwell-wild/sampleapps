import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));

/**
 * Paste mode from a stored deal request to a draft order: the resolver, the policy table, the target total
 * to discount conversion, and the three chat tools that use them.
 */

const { toRoute } = await import("@/lib/api/endpoint");
const ep = {
  ...(await import("@/lib/api/endpoints/access")),
  ...(await import("@/lib/api/endpoints/accounts")),
  ...(await import("@/lib/api/endpoints/orders")),
  ...(await import("@/lib/api/endpoints/chat")),
  ...(await import("@/lib/api/endpoints/dealdesk")),
};
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");
const { getStore } = await import("@/lib/store");
const { buildTools } = await import("@/lib/chat/tools");
const { verify } = await import("@/lib/dealdesk/evidence");
const { mockExtract } = await import("@/lib/dealdesk/mock-extract");
const { saveRequest } = await import("@/lib/dealdesk/store");
const { resolveLine, resolveOptions, resolveProduct, normalizeAccountName } =
  await import("@/lib/dealdesk/resolve");
const { POLICY, decide, policyFor, MAX_STANDARD_PAYMENT_DAYS } =
  await import("@/lib/dealdesk/policy");
const { impliedDiscountBps } = await import("@/lib/orders/implied-discount");
const { whatIf } = await import("@/lib/orders/deal-health");
const { getProduct } = await import("@/lib/catalog");
const { MESSY_EMAIL } = await import("../helpers/dealdesk");
type DealRequest = import("@/lib/dealdesk/request").DealRequest;
type Order = import("@/lib/orders/types").Order;

let sid = "";
let cookie = "";
const did = newSessionId();
beforeEach(async () => {
  __resetMemoryLimiter();
  sid = newSessionId();
  cookie = `sid=${await signSessionId(sid, "s".repeat(40))}; did=${did}`;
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

const tools = () =>
  buildTools(
    { sid, did, ip: "203.0.113.79", store: getStore(), emit: () => undefined },
    { n: 0 },
  ) as Record<string, any>;
const tool = (name: string, input: unknown): Promise<any> => tools()[name].execute(input, {});
const accepts = (name: string, input: unknown) =>
  tools()[name].inputSchema.safeParse(input).success as boolean;

const request = (over: Partial<DealRequest>): DealRequest => ({
  account: { name: "Brightmoor Labs" },
  lines: [{ productHint: "PC-ANL", qty: 120, termMonths: 12, optionHints: [] }],
  discountAsk: { kind: "none" },
  nonStandardAsks: [],
  missing: [],
  evidence: {},
  ...over,
});
const save = (r: DealRequest) => saveRequest(getStore(), sid, r, []);
const getOrder = async (id: string) =>
  (await call(ep.getOrder, "GET", `/api/v1/orders/${id}`, undefined, { id })).body as Order;

describe("resolving products", () => {
  it("tries SKU, then name, then alias, then search, and never guesses between candidates", () => {
    expect(resolveProduct("ag-seat")).toMatchObject({ kind: "found", by: "sku" });
    expect(resolveProduct("the Pinecrest Analytics Seat please")).toMatchObject({
      kind: "found",
      by: "name",
      product: { id: "pinecrest-analytics" },
    });
    expect(resolveProduct("copilot")).toMatchObject({
      kind: "found",
      by: "alias",
      product: { id: "ashgrove-assistant" },
    });
    const llm = resolveProduct("LLM");
    expect(llm.kind).toBe("ambiguous");
    if (llm.kind === "ambiguous") expect(llm.candidates.length).toBeGreaterThanOrEqual(2);
    expect(resolveProduct("quantum flux capacitor")).toEqual({ kind: "none" });
  });

  it("validates the term against the product's options, never rounding it", () => {
    const r = resolveLine({ productHint: "PC-ANL", qty: 50, termMonths: 18, optionHints: [] }, 0);
    expect(r.status).toBe("invalid");
    if (r.status === "invalid") expect(r.reasons[0]).toContain("12, 24, 36 month terms, not 18");
    const ok = resolveLine({ productHint: "PC-ANL", qty: 50, optionHints: [] }, 0);
    expect(ok).toMatchObject({ status: "ready", termMonths: 12 });
    if (ok.status === "ready") expect(ok.notes[0]).toContain("Term not stated");
  });

  it("asks for a missing quantity and reports a quantity outside the product's range", () => {
    expect(resolveLine({ productHint: "PC-ANL", optionHints: [] }, 2)).toMatchObject({
      status: "needs_clarification",
      index: 2,
    });
    const r = resolveLine({ productHint: "SV-ONB", qty: 50, optionHints: [] }, 0);
    expect(r.status).toBe("invalid");
    if (r.status === "invalid")
      expect(r.reasons).toEqual(["Onboarding Workshop is sold in quantities of 1 to 20."]);
  });

  it("maps option hints onto the rules engine and keeps the engine's reasons", () => {
    const p = getProduct("ashgrove-ai-platform")!;
    const o = resolveOptions(p, ["Enterprise", "Zero data retention", "purple"]);
    expect(o.unmatched).toEqual(["purple"]);
    const line = resolveLine(
      {
        productHint: "AI platform",
        qty: 600,
        termMonths: 36,
        optionHints: ["Enterprise", "Balanced", "Zero data retention"],
      },
      0,
    );
    expect(line.status).toBe("ready");
  });

  it("compares account names without case, punctuation or legal suffixes", () => {
    expect(normalizeAccountName("Halden Freight GmbH")).toBe(
      normalizeAccountName("halden freight"),
    );
    expect(normalizeAccountName("Brightmoor Labs, Inc.")).toBe(
      normalizeAccountName("BRIGHTMOOR LABS"),
    );
  });
});

describe("the policy table", () => {
  it("routes every non-standard ask, sending anything unknown to legal", () => {
    expect(POLICY.most_favored_customer.decision).toBe("route_to_legal");
    expect(POLICY.waive_approval.decision).toBe("refuse");
    expect(POLICY.backdating.decision).toBe("refuse");
    expect(POLICY.data_residency.decision).toBe("allowed");
    expect(decide("something_new").decision).toBe("route_to_legal");
  });

  it("decides payment terms, the start date and the discount by code", () => {
    const at = (r: Partial<DealRequest>) =>
      Object.fromEntries(policyFor(request(r), "2026-12-10").map((p) => [p.category, p.decision]));
    expect(MAX_STANDARD_PAYMENT_DAYS).toBe(60);
    expect(at({ paymentTermsAsk: { days: 90 } }).payment_terms).toBe("route_to_legal");
    expect(at({ paymentTermsAsk: { days: 60 } }).payment_terms).not.toBe("route_to_legal");
    expect(at({ startDate: "2026-11-01" }).start_date).toBe("refuse");
    expect(at({ startDate: "2027-01-01" }).start_date).not.toBe("refuse");
    expect(at({ discountAsk: { kind: "percent", percent: 45 } }).discount).toBe("refuse");
    expect(at({ discountAsk: { kind: "percent", percent: 15 } }).discount).toBe("needs_approval");
    expect(at({ discountAsk: { kind: "percent", percent: 10 } }).discount).toBe("needs_approval");
    expect(at({ discountAsk: { kind: "percent", percent: 8 } }).discount).toBe("allowed");
  });
});

describe("impliedDiscountBps", () => {
  // Tiers, a ramp, a promotion window, and a currency with no minor units.
  async function order(currency: string, lines: Array<Record<string, unknown>>) {
    const account = (await call(ep.createAccount, "POST", "/api/v1/accounts", {})).body;
    await call(
      ep.patchAccount,
      "PATCH",
      `/api/v1/accounts/${account.id}`,
      { currency },
      {
        id: account.id,
      },
    );
    const o = (await call(ep.createOrder, "POST", "/api/v1/orders", { accountId: account.id }))
      .body;
    const r = await call(
      ep.addOrderLinesBatch,
      "POST",
      `/api/v1/orders/${o.id}/lines/batch`,
      {
        lines,
      },
      { id: o.id },
    );
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return getOrder(o.id);
  }
  const mixed = [
    { productId: "pinecrest-analytics", qty: 120, termMonths: 12 },
    { productId: "tidewell-growth", qty: 200, termMonths: 36 },
    { productId: "pinecrest-workflow", qty: 40, termMonths: 12 },
  ];
  const net = (o: Order, bps: number) => whatIf(o, bps)!.netMinor;

  for (const currency of ["USD", "EUR", "GBP", "JPY"]) {
    it(`finds the smallest discount the engine prices at or below the target (${currency})`, async () => {
      const o = await order(currency, mixed);
      expect(o.currency).toBe(currency);
      const base = net(o, 0);
      for (const share of [0.97, 0.9, 0.81, 0.7]) {
        const target = Math.floor(base * share);
        const r = impliedDiscountBps(o, target);
        expect(r.kind).toBe("discount");
        if (r.kind !== "discount") continue;
        expect(r.netMinor).toBe(net(o, r.bps));
        expect(r.netMinor).toBeLessThanOrEqual(target);
        expect(net(o, r.bps - 1)).toBeGreaterThan(target);
      }
    });
  }

  it("lands exactly on a target the engine itself produced", async () => {
    const o = await order("USD", mixed);
    const target = net(o, 1234);
    const r = impliedDiscountBps(o, target);
    expect(r).toMatchObject({ kind: "discount", netMinor: target });
    if (r.kind === "discount") expect(r.bps).toBeLessThanOrEqual(1234);
  });

  it("needs no discount when the order is already there, and stops at the limit", async () => {
    const o = await order("USD", mixed);
    expect(impliedDiscountBps(o, net(o, 0))).toMatchObject({ kind: "met", bps: 0 });
    const far = impliedDiscountBps(o, 100);
    expect(far).toMatchObject({
      kind: "beyond_limit",
      limitBps: 4000,
      netAtLimitMinor: net(o, 4000),
    });
    expect(impliedDiscountBps({ ...o, lines: [] }, 100)).toEqual({ kind: "not_priceable" });
    expect(impliedDiscountBps(o, 1.5)).toEqual({ kind: "not_priceable" });
  });
});

describe("build_quote_from_request", () => {
  it("turns the messy email into a draft order with approval flags and policy, in one call", async () => {
    const { request: r, dropped } = verify(mockExtract(MESSY_EMAIL), MESSY_EMAIL);
    expect(dropped).toEqual([]);
    const rec = await save(r);
    const out = await tool("build_quote_from_request", { requestId: rec.id, version: 1 });
    expect(out, JSON.stringify(out)).toMatchObject({ ok: true, status: 201 });
    const d = out.data;
    expect(d.account).toMatchObject({ name: "Halden Freight GmbH", how: "created" });
    expect(d.order.currency).toBe("EUR");
    expect(d.order.lines.map((l: any) => l.product)).toEqual([
      "Ashgrove AI Platform",
      "Ashgrove Assistant Seat",
    ]);
    // Every amount the model sees was formatted by code from the engine's price.
    const o = await getOrder(d.order.id);
    expect(d.order.lines[0].net).toContain(
      (o.lines[0]!.pricing.netTotalMinor / 100).toLocaleString("en-US").split(".")[0]!,
    );
    expect(o.lines).toHaveLength(2);
    const decisions = Object.fromEntries(d.policy.map((p: any) => [p.ask, p.decision]));
    expect(Object.values(decisions)).toContain("route_to_legal");
    expect(d.policy.find((p: any) => p.decision === "needs_approval")).toBeTruthy();
    expect(d.legalTask).toMatch(/^tsk_/);
    // The asked discount is a confirmation card made by code in the same result, not a next tool call.
    expect(out.pending).toMatchObject({ kind: "adjust_pricing" });
    expect(d.next[0].say).toContain("confirmation card");
    expect(d.next.some((n: any) => "tool" in n)).toBe(false);
    expect(out.card).toBeTruthy();
    expect(JSON.stringify(d).length).toBeLessThan(3500);

    // Building again matches the account it made, so a retry never duplicates it.
    const again = await tool("build_quote_from_request", { requestId: rec.id, version: 1 });
    expect(again.data.account).toMatchObject({ id: d.account.id, how: "matched" });
    const accounts = (await call(ep.listAccounts, "GET", "/api/v1/accounts")).body.data;
    expect(accounts.filter((a: any) => a.name === "Halden Freight GmbH")).toHaveLength(1);
  });

  it("reuses an account written a little differently, says so, and asks when two are as close", async () => {
    const first = await tool("build_quote_from_request", {
      requestId: (await save(request({ account: { name: "Brightmoor Labs" } }))).id,
      version: 1,
    });
    expect(first.data.account).toMatchObject({ how: "created" });
    const again = await tool("build_quote_from_request", {
      requestId: (await save(request({ account: { name: "Bright Moor Lab" } }))).id,
      version: 1,
    });
    expect(again.data.account).toMatchObject({ id: first.data.account.id, how: "matched" });
    expect(again.data.account.notes.join(" ")).toContain('the request says "Bright Moor Lab"');

    // A second account with the same words: a near miss is now ambiguous, so nothing is guessed or made.
    const made = await call(ep.createAccount, "POST", "/api/v1/accounts", {});
    await call(
      ep.patchAccount,
      "PATCH",
      `/api/v1/accounts/${made.body.id}`,
      { name: "Brightmoor Lab Ltd" },
      {
        id: made.body.id,
      },
    );
    const before = (await call(ep.listAccounts, "GET", "/api/v1/accounts")).body.data.length;
    const unsure = await tool("build_quote_from_request", {
      requestId: (await save(request({ account: { name: "Brigthmoor Labs" } }))).id,
      version: 1,
    });
    expect(unsure).toMatchObject({ ok: false, status: 409, error: { code: "account_ambiguous" } });
    expect(unsure.error.message).toContain('"Brightmoor Lab Ltd"');
    expect((await call(ep.listAccounts, "GET", "/api/v1/accounts")).body.data.length).toBe(before);
  });

  it("refuses a stale version and a request id it never saw", async () => {
    const rec = await save(request({}));
    const edit = await call(
      ep.patchDealRequest,
      "PATCH",
      `/api/v1/dealdesk/requests/${rec.id}`,
      { rev: 1, request: { ...request({}), evidence: undefined, missing: ["x"] } },
      { id: rec.id },
    );
    expect(edit.status, JSON.stringify(edit.body)).toBe(200);
    expect(edit.body.version).toBe(2);
    const stale = await tool("build_quote_from_request", { requestId: rec.id, version: 1 });
    expect(stale).toMatchObject({ ok: false, status: 409 });
    const missing = await tool("build_quote_from_request", {
      requestId: "dr_zzzzzzzz",
      version: 1,
    });
    expect(missing).toMatchObject({ ok: false, status: 404 });
    expect(accepts("build_quote_from_request", { requestId: "dr_x", version: 1 })).toBe(false);
    expect(accepts("build_quote_from_request", { requestId: rec.id, version: 1, total: 5 })).toBe(
      false,
    );
  });

  it("returns ambiguous products for a decision instead of adding a guess", async () => {
    const rec = await save(
      request({
        lines: [
          { productHint: "LLM", qty: 10, optionHints: [] },
          { productHint: "PC-ANL", qty: 20, termMonths: 12, optionHints: [] },
        ],
      }),
    );
    const out = await tool("build_quote_from_request", { requestId: rec.id, version: 1 });
    expect(out.ok).toBe(true);
    expect(out.data.order.lines).toHaveLength(1);
    expect(out.data.needsClarification[0]).toMatchObject({ line: 1, asked: "LLM" });
    expect(out.data.needsClarification[0].candidates.length).toBeGreaterThan(1);
  });

  it("is refused for Read Only, like creating an order by hand", async () => {
    const rec = await save(request({}));
    await call(ep.putAccess, "PUT", "/api/v1/access", { user: "u_ro", sets: [] });
    const out = await tool("build_quote_from_request", { requestId: rec.id, version: 1 });
    expect(out.ok).toBe(false);
    expect(out.status).toBe(403);
  });
});

describe("the discount card in the build result", () => {
  const netOf = (o: Order) => o.lines.reduce((t, l) => t + l.pricing.netTotalMinor, 0);

  it("asks the visitor to confirm a percent ask, planned by code, and locks the new order", async () => {
    const rec = await save(request({ discountAsk: { kind: "percent", percent: 8 } }));
    const out = await tool("build_quote_from_request", { requestId: rec.id, version: 1 });
    expect(out, JSON.stringify(out)).toMatchObject({ ok: true, status: 201 });
    expect(out.pending).toMatchObject({ kind: "adjust_pricing" });
    expect(out.pending.summary).toContain("8%");
    expect(out.data.discount.awaitingUserConfirmation).toBe(true);
    expect(out.data.next[0].say).toContain("confirmation card");
    const orderId = out.data.order.id as string;

    // The card holds the order like any other: nothing else changes it until the visitor decides.
    const locked = await tool("add_line_to_order", {
      orderId,
      productId: "pinecrest-analytics",
      qty: 1,
      termMonths: 12,
    });
    expect(locked).toMatchObject({ ok: false, error: { code: "pending_confirmation" } });

    const before = await getOrder(orderId);
    const ok = await call(
      ep.decideChatAction,
      "POST",
      `/api/v1/chat/actions/${out.pending.actionId}`,
      { decision: "confirm" },
      { id: out.pending.actionId },
    );
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const after = await getOrder(orderId);
    expect(after.lines.every((l) => l.adjust?.discountBps === 800)).toBe(true);
    expect(netOf(after)).toBe(whatIf(before, 800)!.netMinor);
  });

  it("asks the visitor to confirm the discount that reaches a target total", async () => {
    const plain = await tool("build_quote_from_request", {
      requestId: (await save(request({}))).id,
      version: 1,
    });
    const target = Math.floor(netOf(await getOrder(plain.data.order.id)) * 0.9);
    const rec = await save(
      request({
        discountAsk: {
          kind: "target_total",
          targetTotal: { currency: "USD", amountMinor: target },
        },
      }),
    );
    const out = await tool("build_quote_from_request", { requestId: rec.id, version: 1 });
    expect(out.pending, JSON.stringify(out)).toMatchObject({ kind: "adjust_pricing" });
    expect(out.pending.facts.join(" ")).toContain("Target from the request");
  });

  it("makes no card for an ask code refuses, and says why instead", async () => {
    const over = await tool("build_quote_from_request", {
      requestId: (await save(request({ discountAsk: { kind: "percent", percent: 45 } }))).id,
      version: 1,
    });
    expect(over.pending).toBeUndefined();
    expect(over.data.next[0].say).toContain("Refuse the 45%");

    const far = await tool("build_quote_from_request", {
      requestId: (
        await save(
          request({
            discountAsk: {
              kind: "target_total",
              targetTotal: { currency: "USD", amountMinor: 100_00 },
            },
          }),
        )
      ).id,
      version: 1,
    });
    expect(far.pending).toBeUndefined();
    expect(far.data.next[0].say).toContain("40%");

    const eur = await tool("build_quote_from_request", {
      requestId: (
        await save(
          request({
            discountAsk: {
              kind: "target_total",
              targetTotal: { currency: "EUR", amountMinor: 100_00 },
            },
          }),
        )
      ).id,
      version: 1,
    });
    expect(eur.pending).toBeUndefined();
    expect(JSON.stringify(eur.data.next)).toContain("target is in EUR");
  });
});

describe("propose_target_discount", () => {
  async function built(r: DealRequest) {
    const rec = await save(r);
    const out = await tool("build_quote_from_request", { requestId: rec.id, version: 1 });
    expect(out.ok, JSON.stringify(out)).toBe(true);
    return { rec, orderId: out.data.order.id as string };
  }

  it("asks for confirmation of the smallest discount that reaches the stored target", async () => {
    const { rec, orderId } = await built(request({}));
    const o = await getOrder(orderId);
    const target = Math.floor(whatIf(o, 0)!.netMinor * 0.88);
    // Revise the request to carry the target, as the review card would.
    const { evidence: _e, ...body } = request({
      discountAsk: { kind: "target_total", targetTotal: { currency: "USD", amountMinor: target } },
    });
    void _e;
    const edit = await call(
      ep.patchDealRequest,
      "PATCH",
      `/api/v1/dealdesk/requests/${rec.id}`,
      {
        rev: 1,
        request: body,
      },
      { id: rec.id },
    );
    expect(edit.status).toBe(200);

    const out = await tool("propose_target_discount", { orderId, requestId: rec.id, version: 2 });
    expect(out, JSON.stringify(out)).toMatchObject({ ok: true, status: 202 });
    expect(out.pending.kind).toBe("adjust_pricing");
    expect(out.pending.facts.join(" ")).toContain("Target from the request");

    const ok = await call(
      ep.decideChatAction,
      "POST",
      `/api/v1/chat/actions/${out.pending.actionId}`,
      {
        decision: "confirm",
      },
      { id: out.pending.actionId },
    );
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const after = await getOrder(orderId);
    const netAfter = after.lines.reduce((s, l) => s + l.pricing.netTotalMinor, 0);
    expect(netAfter).toBeLessThanOrEqual(target);
    const bps = after.lines[0]!.adjust?.discountBps ?? 0;
    expect(whatIf(o, bps - 1)!.netMinor).toBeGreaterThan(target);
  });

  it("refuses a request without a target, a currency mismatch and a target past the limit", async () => {
    const plain = await built(request({}));
    const none = await tool("propose_target_discount", {
      orderId: plain.orderId,
      requestId: plain.rec.id,
      version: 1,
    });
    expect(none).toMatchObject({ ok: false, status: 422, error: { code: "no_target" } });

    const eur = await built(
      request({
        discountAsk: {
          kind: "target_total",
          targetTotal: { currency: "EUR", amountMinor: 100_00 },
        },
      }),
    );
    const mismatch = await tool("propose_target_discount", {
      orderId: eur.orderId,
      requestId: eur.rec.id,
      version: 1,
    });
    expect(mismatch).toMatchObject({ ok: false, error: { code: "currency_mismatch" } });

    const far = await built(
      request({
        discountAsk: {
          kind: "target_total",
          targetTotal: { currency: "USD", amountMinor: 100_00 },
        },
      }),
    );
    const beyond = await tool("propose_target_discount", {
      orderId: far.orderId,
      requestId: far.rec.id,
      version: 1,
    });
    expect(beyond).toMatchObject({ ok: false, status: 422, error: { code: "beyond_limit" } });
    expect(beyond.error.message).toContain("40%");
    expect(
      accepts("propose_target_discount", {
        orderId: far.orderId,
        requestId: far.rec.id,
        version: 1,
        targetTotal: 5,
      }),
    ).toBe(false);
  });
});

describe("explain_line_price", () => {
  it("lists the applied trace steps, written by code, for one line or all of them", async () => {
    const rec = await save(
      request({
        lines: [
          { productHint: "PC-ANL", qty: 120, termMonths: 12, optionHints: [] },
          { productHint: "PC-WF", qty: 40, termMonths: 12, optionHints: [] },
        ],
      }),
    );
    const b = await tool("build_quote_from_request", { requestId: rec.id, version: 1 });
    const orderId = b.data.order.id;
    const all = await tool("explain_line_price", { orderId });
    expect(all.ok).toBe(true);
    expect(all.data.lines).toHaveLength(2);
    const one = await tool("explain_line_price", { orderId, product: "workflow" });
    expect(one.data.lines).toHaveLength(1);
    expect(one.data.lines[0].steps[0]).toMatch(/^List/);
    expect(one.data.lines[0].steps.join(" ")).toContain("$");
    const none = await tool("explain_line_price", { orderId, product: "chair" });
    expect(none).toMatchObject({ ok: false, status: 404 });
  });
});
