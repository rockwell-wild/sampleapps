import { wrapLanguageModel } from "ai";
import { describe, expect, it, vi } from "vitest";

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));

/**
 * Live evals stay on Groq's free plan: calls are paced under the per-minute caps, each model stops at its
 * share of the day, a quota stop is never scored, and the matrix runs as a resumable multi-day cycle.
 */
const F = await import("@/lib/evals/free-tier");
const C = await import("@/lib/evals/cycle");
const { runSuite, TOKENS_PER_SCENARIO } = await import("@/lib/evals/suite");
const { loadScenarios } = await import("@/lib/evals/load");
const { createMockChatModel } = await import("@/lib/chat/mock-model");
const { MATRIX_MODELS, MATRIX_REPEATS } = await import("@/lib/evals/results");
const { CHAT, dailyBudget } = await import("@/lib/chat/config");

const all = loadScenarios();
const LIMITS = { rpm: 10, rpd: 100, tpm: 8_000, tpd: 200_000 };

function clock() {
  let t = 0;
  const slept: number[] = [];
  return {
    now: () => t,
    sleep: async (ms: number) => {
      slept.push(ms);
      t += ms;
    },
    slept,
  };
}

describe("the pacer", () => {
  it("waits for the rolling minute instead of going over the token or request cap", async () => {
    const c = clock();
    const p = new F.Pacer(LIMITS, c.now, c.sleep);
    await p.admit(6_000);
    p.settle(6_000, {
      estimatedInput: 4_000,
      maxOutput: 2_000,
      inputTokens: 4_000,
      outputTokens: 500,
    });
    await p.admit(6_000); // 4,500 used in this minute: must wait for it to age out
    expect(c.now()).toBeGreaterThanOrEqual(60_000);
    const r = new F.Pacer({ ...LIMITS, rpm: 2 }, c.now, c.sleep);
    const start = c.now();
    await r.admit(10);
    await r.admit(10);
    await r.admit(10);
    expect(c.now() - start).toBeGreaterThanOrEqual(60_000);
  });

  // Live smoke 2026-12-10: reserving the whole 2,000-token answer allowance made a chat step after an
  // extraction wait out most of a minute, inside the turn's 45-second request timeout.
  it("holds a realistic answer allowance, so a turn step right after an extraction is not held back", async () => {
    expect(F.OUTPUT_RESERVE).toBeLessThan(1_000);
    const c = clock();
    const p = new F.Pacer(LIMITS, c.now, c.sleep);
    const extraction = 3_200 + F.OUTPUT_RESERVE;
    await p.admit(extraction);
    p.settle(extraction, {
      estimatedInput: 3_200,
      maxOutput: 2_000,
      inputTokens: 1_850,
      outputTokens: 330,
    });
    await p.admit(4_500 + F.OUTPUT_RESERVE); // the first chat step: 2,180 + 5,100 fits in 8,000
    expect(c.slept).toEqual([]);
  });

  it("stops at its share of the day and refuses a call larger than the minute cap", async () => {
    const c = clock();
    const p = new F.Pacer(LIMITS, c.now, c.sleep);
    p.dayTokens = LIMITS.tpd * F.DAILY_SHARE - 1_000;
    await expect(p.admit(5_000)).rejects.toBeInstanceOf(F.DailyBudgetReached);
    expect(p.stopReason).toContain("free-tier share");
    const q = new F.Pacer(LIMITS, c.now, c.sleep);
    await expect(q.admit(9_000)).rejects.toBeInstanceOf(F.RequestTooLarge);
    expect(new F.Pacer(null).remaining().tokens).toBe(Infinity);
  });

  it("every compared model has free-plan limits, and the default chat model is one of them", () => {
    for (const id of MATRIX_MODELS) expect(F.GROQ_FREE_LIMITS[id], id).toBeDefined();
    expect(F.GROQ_FREE_LIMITS[CHAT.defaultModel]).toBeDefined();
    // The chat's own daily cap stays under one model's free daily tokens.
    expect(dailyBudget()).toBeLessThanOrEqual(F.GROQ_FREE_LIMITS[CHAT.defaultModel]!.tpd);
  });

  it("meters the real prompts: every call of every scenario fits the per-minute cap", async () => {
    let worst = 0;
    let total = 0;
    for (const s of all.slice(0, 20)) {
      const p = new F.Pacer(null);
      const { runScenario } = await import("@/lib/evals/runner");
      const { truthFor } = await import("@/lib/evals/truth");
      await runScenario(
        s,
        truthFor(s),
        { id: "mock", model: F.pacedModel(createMockChatModel(), p) },
        1,
      );
      expect(p.calls.length).toBeGreaterThan(1);
      for (const c of p.calls) worst = Math.max(worst, c.estimatedInput + c.maxOutput);
      total += p.calls.reduce((a, c) => a + c.estimatedInput, 0);
    }
    expect(worst).toBeLessThan(LIMITS.tpm);
    // The budget constant covers the measured input with room for output.
    expect(total / 20).toBeLessThan(TOKENS_PER_SCENARIO);
  });
});

describe("a quota stop", () => {
  it("ends the model's day before a scenario that would not fit", async () => {
    const c = clock();
    // 12 requests a day: 10 in the share, and each scenario makes 3 calls.
    const p = new F.Pacer({ ...LIMITS, rpd: 12 }, c.now, c.sleep);
    const model = { id: "mock", model: F.pacedModel(createMockChatModel(), p) };
    const { runs, stopped } = await runSuite({ scenarios: all.slice(0, 6), model, pacer: p });
    expect(stopped).toContain("resumes tomorrow");
    expect(runs).toHaveLength(1);
    expect(p.dayRequests).toBeLessThanOrEqual(10);
  });

  it("discards a run cut off in the middle instead of scoring it", async () => {
    const c = clock();
    class CutOff extends F.Pacer {
      n = 0;
      override async admit(cost: number) {
        if (++this.n === 5) {
          this.stopReason = "Today's free-tier share for this model is used.";
          throw new F.DailyBudgetReached(this.stopReason);
        }
        return super.admit(cost);
      }
    }
    const p = new CutOff(LIMITS, c.now, c.sleep);
    const model = { id: "mock", model: F.pacedModel(createMockChatModel(), p) };
    const { runs, stopped } = await runSuite({ scenarios: all.slice(0, 4), model, pacer: p });
    expect(stopped).toContain("free-tier share");
    expect(runs.map((r) => r.scenarioId)).toEqual([all[0]!.id]);
    expect(runs.every((r) => r.pass)).toBe(true);
  });
});

describe("a provider that refuses with its rate limit", () => {
  /** The mock model behind a provider that answers every call with a 429 carrying `body`. */
  const refusing = (body: string) => {
    const refuse = () => {
      throw Object.assign(new Error("Too Many Requests"), {
        statusCode: 429,
        responseBody: body,
        responseHeaders: {},
      });
    };
    return {
      id: "mock",
      model: wrapLanguageModel({
        model: createMockChatModel() as Parameters<typeof wrapLanguageModel>[0]["model"],
        middleware: { specificationVersion: "v4", wrapGenerate: refuse, wrapStream: refuse },
      }),
    };
  };

  it("stops the model on a daily cap instead of scoring the scenarios as failures", async () => {
    const tpd = "Rate limit reached on tokens per day (TPD): Limit 200000, Used 198653";
    const { runs, stopped } = await runSuite({
      scenarios: all.slice(0, 3),
      model: refusing(tpd),
      limitWaitMs: 1,
    });
    expect(stopped).toContain("daily limit");
    expect(runs).toEqual([]);
  });

  it("stops, unscored, when the per-minute limit outlasts its retries", async () => {
    const { runs, stopped } = await runSuite({
      scenarios: all.slice(0, 3),
      model: refusing("Rate limit reached on tokens per minute (TPM)"),
      limitWaitMs: 1,
    });
    expect(stopped).toContain("kept refusing");
    expect(runs).toEqual([]);
  });
});

describe("the multi-day cycle", () => {
  const ids = ["clean_single-01", "clean_single-02", "messy_thread-01"];
  const held = ["held-01"];
  const fake = (id: string, repeat: number, pass = true) =>
    ({
      scenarioId: id,
      category: "clean_single",
      repeat,
      pass,
      scores: [],
      result: {
        model: "m",
        latencyMs: 1,
        firstToolMs: 1,
        tokens: { input: 1, output: 1, reasoning: 0, total: 2 },
        costUsd: 0,
      },
    }) as unknown as import("@/lib/evals/suite").ScenarioRun;

  it("runs pass 1, then the held-out set, then the other passes, and publishes each finished pass", () => {
    const s = C.newCycle({
      models: ["m"],
      repeats: 2,
      scenarioIds: ids,
      heldoutIds: held,
      now: "t",
    });
    expect(C.remainingWork(s, "m").map((w) => `${w.set}:${w.scenarioId}#${w.repeat}`)).toEqual([
      "public:clean_single-01#1",
      "public:clean_single-02#1",
      "public:messy_thread-01#1",
      "heldout:held-01#1",
      "public:clean_single-01#2",
      "public:clean_single-02#2",
      "public:messy_thread-01#2",
    ]);
    // Day 1: two runs. Nothing to publish.
    C.recordRuns(s, "m", [fake(ids[0]!, 1), fake(ids[1]!, 1)]);
    expect(C.publishablePasses(s)).toBe(0);
    // Day 2: pass 1 completes, held-out recorded as counts only.
    C.recordRuns(s, "m", [fake(ids[2]!, 1, false)]);
    C.recordHeldout(s, "m", [fake("held-01", 1, true)]);
    expect(C.publishablePasses(s)).toBe(1);
    expect(C.heldoutSummary(s, "m")).toEqual({ runs: 1, passed: 1, passRate: 100 });
    expect(C.isComplete(s)).toBe(false);
    // A failure replaces a passing trace; a pass never replaces a failing one.
    const w = C.recordRuns(s, "m", [
      fake(ids[0]!, 2, false),
      fake(ids[2]!, 2, true),
      fake(ids[1]!, 2),
    ]);
    expect(w.map((r) => r.scenarioId)).toEqual([ids[0]]);
    expect(s.traces.m![ids[2]!]).toEqual({ pass: false, repeat: 1 });
    expect(C.isComplete(s)).toBe(true);
    expect(C.publishedRuns(s, "m", 1)).toHaveLength(3);
    expect(JSON.stringify(s.runs)).not.toContain("held-01");
  });

  it("resumes a matching unfinished cycle and starts over when the set changes or it is done", () => {
    const opts = { models: ["m"], repeats: 1, scenarioIds: ids, heldoutIds: [], now: "t" };
    const s = C.newCycle(opts);
    C.recordRuns(s, "m", [fake(ids[0]!, 1)]);
    expect(C.resumeOrStart(s, opts)).toBe(s);
    expect(C.resumeOrStart(s, { ...opts, scenarioIds: ids.slice(1) })).not.toBe(s);
    C.recordRuns(s, "m", [fake(ids[1]!, 1), fake(ids[2]!, 1)]);
    expect(C.isComplete(s)).toBe(true);
    expect(C.resumeOrStart(s, opts)).not.toBe(s);
  });

  it("schedules the real matrix on the free plan", () => {
    const d = C.cycleDays({
      scenarios: all.length,
      heldout: 10,
      repeats: MATRIX_REPEATS,
      tokensPerScenario: TOKENS_PER_SCENARIO,
      dailyTokens: 200_000 * F.DAILY_SHARE,
    });
    expect(d).toEqual({ perDay: 12, firstPass: 5, total: 16 });
  });
});
