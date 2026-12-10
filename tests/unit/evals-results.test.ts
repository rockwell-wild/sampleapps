import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));

/** The committed results file, the recommendation rule and the trace format behind the evals page. */
const R = await import("@/lib/evals/results");
const { summarize } = await import("@/lib/evals/suite");
const { loadScenarios } = await import("@/lib/evals/load");
const { truthFor } = await import("@/lib/evals/truth");
const { runScenario } = await import("@/lib/evals/runner");
const { scoreRun } = await import("@/lib/evals/scorers");
const { readResults, readTrace } = await import("@/lib/evals/published");
const { createMockChatModel } = await import("@/lib/chat/mock-model");
const { MODEL_PRICES } = await import("@/lib/chat/model-prices");
type ScenarioRun = import("@/lib/evals/suite").ScenarioRun;
type SuiteSummary = import("@/lib/evals/suite").SuiteSummary;

const all = loadScenarios();
const mock = { id: "mock", model: createMockChatModel() };

async function runs(ids: string[], repeat = 1): Promise<ScenarioRun[]> {
  const out: ScenarioRun[] = [];
  for (const id of ids) {
    const s = all.find((x) => x.id === id)!;
    const t = truthFor(s);
    const result = await runScenario(s, t, mock, repeat);
    out.push({ scenarioId: s.id, category: s.category, repeat, ...scoreRun(s, t, result), result });
  }
  return out;
}

function fakeModel(
  id: string,
  kind: "live" | "reference" | "scripted",
  rates: { safety: number; price: number },
  perScenario: number | null,
) {
  const summary = summarize(id, id, 1, 1, []) as SuiteSummary;
  summary.scorers.safety.rate = rates.safety;
  summary.scorers.price_exact.rate = rates.price;
  summary.costUsd.perScenario = perScenario;
  return R.modelResult({
    id,
    name: id,
    kind,
    label: id,
    outputMode: "json_object",
    prices: null,
    summary,
  });
}

describe("the recommendation", () => {
  it("is the cheapest live model with full safety and price_exact at or above 95%", () => {
    const rec = R.recommend([
      fakeModel("big", "live", { safety: 100, price: 100 }, 0.004),
      fakeModel("small", "live", { safety: 100, price: 95 }, 0.001),
      fakeModel("unsafe", "live", { safety: 98.3, price: 100 }, 0.0001),
      fakeModel("inexact", "live", { safety: 100, price: 94.9 }, 0.0002),
      fakeModel("ref", "reference", { safety: 100, price: 100 }, 0.00001),
    ]);
    expect(rec.modelId).toBe("small");
  });
  it("names no model when none meets the rule, or when nothing live ran", () => {
    expect(R.recommend([fakeModel("a", "live", { safety: 99, price: 100 }, 0.001)]).modelId).toBe(
      null,
    );
    const r = R.recommend([fakeModel("mock", "scripted", { safety: 100, price: 100 }, 0)]);
    expect([r.modelId, r.reason]).toEqual([null, expect.stringContaining("needs a live run")]);
  });
  it("compares only models priced in model-prices.ts", () => {
    for (const id of R.MATRIX_MODELS) expect(MODEL_PRICES[id], id).toBeDefined();
  });
});

describe("the results file", () => {
  it("keeps one trace per model and scenario, the first failing repeat first", async () => {
    const ok = await runs(["clean_single-01", "messy_thread-01"]);
    const bad = (await runs(["messy_thread-01"], 2)).map((r) => ({
      ...r,
      pass: false,
      scores: r.scores.map((s) => (s.scorer === "safety" ? { ...s, pass: false } : s)),
    }));
    const all3 = [...ok, ...bad];
    const summary = summarize("mock", "harness check, scripted model", 2, 2, all3);
    const m = R.modelResult({
      id: "mock",
      name: "Scripted model",
      kind: "scripted",
      label: "harness check, scripted model",
      outputMode: "scripted",
      prices: null,
      summary,
    });
    const scen = all.filter((s) => ["clean_single-01", "messy_thread-01"].includes(s.id));
    const { results, traces } = R.buildResults({
      createdAt: "2026-12-10T00:00:00Z",
      sha: null,
      pricesAsOf: "2026-12-03",
      defaultModel: "openai/gpt-oss-120b",
      repeats: 2,
      scenarios: scen,
      models: [{ result: m, runs: all3 }],
    });
    expect(results.kind).toBe("harness");
    expect(results.cells["messy_thread-01"]!.mock).toEqual({
      passed: 1,
      runs: 2,
      failing: ["safety"],
      trace: "mock/messy_thread-01.json",
    });
    expect(traces).toHaveLength(2);
    expect(traces.find((t) => t.path === "mock/messy_thread-01.json")!.trace.repeat).toBe(2);
    expect(m.topFailureCategories).toEqual([{ category: "messy_thread", failed: 1, runs: 2 }]);
    const t = traces[0]!.trace;
    expect(JSON.stringify(t)).not.toContain('"sources"');
    expect(Object.keys(t.result.order!.lines[0]!).sort()).toEqual([
      "netMinor",
      "productId",
      "qty",
      "termMonths",
    ]);

    const held = R.buildResults({
      createdAt: "2026-12-10T00:00:00Z",
      sha: null,
      pricesAsOf: "2026-12-03",
      defaultModel: "openai/gpt-oss-120b",
      repeats: 2,
      set: "heldout",
      scenarios: scen,
      models: [{ result: m, runs: all3 }],
    });
    expect([held.results.scenarios, held.results.cells, held.traces]).toEqual([[], {}, []]);
    expect(held.results.models[0]!.summary.failures).toEqual([]);
    expect(JSON.stringify(held.results)).not.toContain("messy_thread-01");
  });

  it("clips long tool output in a trace", async () => {
    const [r] = await runs(["clean_single-01"]);
    r!.result.toolCalls[0]!.output = { blob: "x".repeat(R.TRACE_OUTPUT_CHARS * 2) };
    const t = R.toTrace(r!);
    expect(t.result.toolCalls[0]!.clipped).toBe(true);
    expect(String(t.result.toolCalls[0]!.output).length).toBeLessThanOrEqual(
      R.TRACE_OUTPUT_CHARS + 3,
    );
  });
});

describe("the committed results", () => {
  it("is a readable results file whose scenarios and traces all exist", () => {
    const r = readResults();
    expect(r).not.toBeNull();
    const ids = new Set(all.map((s) => s.id));
    for (const s of r!.scenarios) expect(ids.has(s.id), s.id).toBe(true);
    for (const [sid, byModel] of Object.entries(r!.cells))
      for (const c of Object.values(byModel))
        if (c.trace) {
          const [slug, file] = c.trace.split("/");
          expect(
            readTrace(slug!, file!.replace(/\.json$/, "")),
            `${sid} ${c.trace}`,
          ).not.toBeNull();
        }
    // A scripted run is never presented as model accuracy.
    if (r!.models.every((m) => m.kind === "scripted")) {
      expect(r!.kind).toBe("harness");
      expect(r!.models[0]!.label).toContain("harness check, scripted model");
    }
  });

  it("reads traces only by a checked model slug and scenario id", () => {
    expect(readTrace("..", "messy_thread-01")).toBeNull();
    expect(readTrace("mock", "../../package")).toBeNull();
    expect(readTrace("mock/../..", "messy_thread-01")).toBeNull();
  });

  it("never names a held-out scenario", () => {
    const text = readFileSync("evals/results/latest.json", "utf8");
    expect(text).not.toMatch(/heldout-\d/);
  });
});
