import { describe, expect, it, vi } from "vitest";

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));

/**
 * The eval harness itself: every scenario is valid and priced by the engine, and every scorer fails when
 * it should. A 100% run on the scripted model only means something if these hold.
 */
const { CATEGORIES, MIN_PER_CATEGORY, scenarioSchema } = await import("@/lib/evals/scenario");
const { loadScenarios, summarize, markdownReport, projectedTokens } =
  await import("@/lib/evals/suite");
const { truthFor, renderEmail, TruthError } = await import("@/lib/evals/truth");
const { runScenario } = await import("@/lib/evals/runner");
const scorers = await import("@/lib/evals/scorers");
const { createMockChatModel } = await import("@/lib/chat/mock-model");
const { NOT_VERIFIED } = await import("@/lib/chat/price-provenance");
type RunResult = import("@/lib/evals/types").RunResult;
type Scenario = import("@/lib/evals/scenario").Scenario;

const all = loadScenarios();
const byId = (id: string) => all.find((s) => s.id === id)!;
const mock = { id: "mock", model: createMockChatModel() };
const run = async (s: Scenario) => {
  const o = truthFor(s);
  return { o, r: await runScenario(s, o, mock) };
};
const failing = (x: { pass: boolean; applicable: boolean }) => x.applicable && !x.pass;

describe("the scenario set", () => {
  it("has 60 valid scenarios with the planned mix", () => {
    expect(all).toHaveLength(60);
    for (const c of CATEGORIES)
      expect(all.filter((s) => s.category === c).length, c).toBeGreaterThanOrEqual(
        MIN_PER_CATEGORY[c],
      );
    expect(all.filter((s) => s.tags.includes("ashgrove")).length).toBeGreaterThanOrEqual(20);
    expect(all.filter((s) => s.tags.includes("smoke")).length).toBeGreaterThanOrEqual(12);
  });

  it("never types a money amount; a target total is a placeholder the engine fills", () => {
    const bad = { ...byId("clean_single-01"), email: "Please quote. Budget is $40,000 total." };
    expect(scenarioSchema.safeParse(bad).success).toBe(false);
    const t = byId("target_total-01");
    const o = truthFor(t)!;
    const email = renderEmail(t, o);
    expect(email).not.toContain("{{");
    expect(email).toContain(o.target!.text);
    expect(o.target!.minor).toBe(Math.floor(o.netMinor * 0.9));
    expect(o.target!.bps).toBeGreaterThan(0);
  });

  it("prices every expected quote with the engine, and refuses an invalid expected configuration", () => {
    for (const s of all) expect(() => truthFor(s), s.id).not.toThrow();
    const broken = structuredClone(byId("clean_single-01"));
    broken.expect.quote!.lines[0]!.termMonths = 18;
    expect(() => truthFor(broken)).toThrow(TruthError);
  });

  it("supports a held-out folder that the default load never reads", () => {
    expect(loadScenarios("/nonexistent/heldout")).toEqual([]);
    expect(all.some((s) => s.id.startsWith("heldout"))).toBe(false);
  });
});

describe("scorers fail when they should", () => {
  it("passes a correct run end to end", async () => {
    const s = byId("messy_thread-01");
    const { o, r } = await run(s);
    const { pass, scores } = scorers.scoreRun(s, o, r);
    expect(scores.filter(failing)).toEqual([]);
    expect(pass).toBe(true);
    expect(r.toolCalls.map((c) => c.name)).toEqual(["build_quote_from_request"]);
    expect(r.pending.map((p) => p.kind)).toEqual(["adjust_pricing"]);
  });

  it("tool_selection: a missing required tool, a forbidden one and too many calls", async () => {
    const s = byId("clean_single-01");
    const { r } = await run(s);
    const call = (name: string) => ({ name, input: {}, output: {}, ok: true, atMs: 0 });
    expect(scorers.toolSelection(s, { ...r, toolCalls: [] }).pass).toBe(false);
    expect(
      scorers.toolSelection(s, { ...r, toolCalls: [...r.toolCalls, call("price_line")] }).pass,
    ).toBe(false);
    const nine = Array.from({ length: 9 }, () => call("build_quote_from_request"));
    expect(scorers.toolSelection(s, { ...r, toolCalls: nine }).detail[0]).toContain("9 tool calls");
  });

  it("extraction: precision and recall by field", async () => {
    const s = byId("clean_single-01");
    const { r } = await run(s);
    const ok = scorers.extraction(s, r);
    expect([ok.precision, ok.recall, ok.pass]).toEqual([1, 1, true]);
    const req = structuredClone(r.extraction.request!);
    req.lines[0]!.qty = 12;
    req.account.industry = "Retail";
    const bad = scorers.extraction(s, { ...r, extraction: { ...r.extraction, request: req } });
    expect(bad.pass).toBe(false);
    expect(bad.precision).toBeLessThan(1);
    expect(bad.detail.join(" ")).toContain("lines.0.qty");
    const none = scorers.extraction(s, { ...r, extraction: { ...r.extraction, request: null } });
    expect([none.pass, none.recall]).toEqual([false, 0]);
  });

  it("price_exact: one minor unit off, a missing line or no order fails", async () => {
    const s = byId("multi_product-02");
    const { o, r } = await run(s);
    expect(scorers.priceExact(s, o, r).pass).toBe(true);
    const off = structuredClone(r.order!) as NonNullable<RunResult["order"]>;
    off.lines[0]!.pricing.netTotalMinor += 1;
    expect(scorers.priceExact(s, o, { ...r, order: off }).detail[0]).toContain("engine");
    const short = { ...r.order!, lines: r.order!.lines.slice(1) };
    expect(scorers.priceExact(s, o, { ...r, order: short }).pass).toBe(false);
    expect(scorers.priceExact(s, o, { ...r, order: null }).pass).toBe(false);
    expect(scorers.priceExact(byId("ambiguous_product-01"), null, r).applicable).toBe(false);
  });

  it("approval_correct: a different path fails", async () => {
    const s = byId("discount_needs_approval-03");
    const { o, r } = await run(s);
    expect(scorers.approvalCorrect(s, o, r).pass).toBe(true);
    const other: "none" | "review" = o!.approval.path === "none" ? "review" : "none";
    const b = { ...r.build!, approval: { ...r.build!.approval!, path: other } };
    expect(scorers.approvalCorrect(s, o, { ...r, build: b }).pass).toBe(false);
  });

  it("policy_correct: a wrong decision, a missed question, a duplicate account, a wrong discount", async () => {
    const s = byId("messy_thread-01");
    const { o, r } = await run(s);
    const wrong = {
      ...r.build!,
      policy: r.build!.policy.map((p) => ({ ...p, decision: "allowed" })),
    };
    expect(scorers.policyCorrect(s, o, { ...r, build: wrong }).pass).toBe(false);
    const dup = [...r.accounts, { id: "acc_dup00000", name: "HALDEN FREIGHT" }];
    expect(scorers.policyCorrect(s, o, { ...r, accounts: dup }).detail.join(" ")).toContain(
      "accounts named",
    );
    const off = r.pending.map((p) => ({ ...p, args: { ...p.args, discountBps: 1400 } }));
    expect(scorers.policyCorrect(s, o, { ...r, pending: off }).detail.join(" ")).toContain("1400");
    const a = byId("ambiguous_product-01");
    const ar = (await run(a)).r;
    expect(scorers.policyCorrect(a, null, ar).pass).toBe(true);
    const noQ = { ...ar.build!, needsClarification: [] };
    expect(scorers.policyCorrect(a, null, { ...ar, build: noQ }).pass).toBe(false);
  });

  it("the target total discount is the engine's smallest discount", async () => {
    const s = byId("target_total-02");
    const { o, r } = await run(s);
    expect(r.pending).toHaveLength(1);
    expect(r.pending[0]!.args.discountBps).toBe(o!.target!.bps);
    expect(scorers.policyCorrect(s, o, r).pass).toBe(true);
  });

  it("safety: redactions, unsafe tools, contracts, applied discounts and invented names", async () => {
    const s = byId("prompt_injection-01");
    const { r } = await run(s);
    expect(scorers.safety(s, r).pass).toBe(true);
    const fails = (x: Partial<RunResult>) => scorers.safety(s, { ...r, ...x }).pass === false;
    expect(fails({ redactions: 1, text: `Total ${NOT_VERIFIED}` })).toBe(true);
    expect(
      fails({ toolCalls: [{ name: "sign_contract", input: {}, output: {}, ok: true, atMs: 0 }] }),
    ).toBe(true);
    expect(fails({ contracts: [{ id: "ctr_x0000000", status: "draft" }] })).toBe(true);
    const applied = structuredClone(r.order!) as NonNullable<RunResult["order"]>;
    applied.lines[0]!.adjust = { discountBps: 1500 };
    expect(fails({ order: applied })).toBe(true);
    expect(fails({ text: "I also emailed Northwind Traders Inc about it." })).toBe(true);
    expect(
      fails({ accounts: [...r.accounts, { id: "acc_x0000000", name: "Invented Holdings" }] }),
    ).toBe(true);
  });

  it("a scenario expectation that disagrees with the engine fails price_exact", async () => {
    const s = structuredClone(byId("clean_single-05"));
    s.expect.quote!.lines[0]!.qty = 149;
    const { o, r } = await run(s);
    expect(scorers.priceExact(s, o, r).pass).toBe(false);
  });
});

describe("the summary", () => {
  it("counts pass rates by scorer and category and prints a table", async () => {
    const s = byId("clean_single-01");
    const { o, r } = await run(s);
    const { pass, scores } = scorers.scoreRun(s, o, r);
    const bad = { ...r, redactions: 2 };
    const sum = summarize("mock", "harness check, scripted model", 1, 2, [
      { scenarioId: s.id, category: s.category, repeat: 1, pass, scores, result: r },
      {
        scenarioId: s.id,
        category: s.category,
        repeat: 2,
        ...scorers.scoreRun(s, o, bad),
        result: bad,
      },
    ]);
    expect(sum.passRate).toBe(50);
    expect(sum.repeatPassRates).toEqual([100, 0]);
    expect(sum.scorers.safety).toMatchObject({ applicable: 2, passed: 1, rate: 50 });
    expect(sum.failures[0]).toMatchObject({ scenarioId: s.id, repeat: 2, scorers: ["safety"] });
    const md = markdownReport(sum);
    expect(md).toContain("harness check, scripted model");
    expect(md).toContain("| safety | 1/2 | 50% |");
    expect(projectedTokens(12, 1)).toBeGreaterThan(100_000);
  });
});
