import { MODEL_PRICES } from "@/lib/chat/model-prices";
import { truthFor, type Truth } from "./truth";
import { runScenario, type EvalModel } from "./runner";
import { CATEGORIES, type Scenario } from "./scenario";
import type { Pacer } from "./free-tier";
import { scoreRun } from "./scorers";
import { SCORERS, type RunResult, type Score, type ScorerName } from "./types";

/** Loading, running and summarizing a set of scenarios. */

export { HELDOUT_DIR, loadScenarios, SCENARIO_DIR } from "./load";

/**
 * Tokens one scenario uses, for budgets and schedules: the prompts measured on the real pipeline average
 * about 11,700 input tokens (extraction about 1,600, then about 4,100 to 4,500 per turn step), plus
 * output. Replace with the mean from the first live run.
 */
export const TOKENS_PER_SCENARIO = 14_000;

export function projectedTokens(scenarios: number, repeats: number): number {
  return scenarios * repeats * TOKENS_PER_SCENARIO;
}

export function projectedCostUsd(modelId: string, tokens: number): number | null {
  const p = MODEL_PRICES[modelId];
  // Most of a run is input; price four fifths of it as input and the rest as output.
  return p ? (tokens * (0.8 * p.input + 0.2 * p.output)) / 1_000_000 : null;
}

/** Whether a run stopped on the provider's rate limit rather than on anything the model did. */
export function providerLimit(r: RunResult): "minute" | "day" | null {
  const text = [r.error, r.extraction.error].filter(Boolean).join(" ");
  if (/daily limit|per day|\bTPD\b|\bRPD\b/i.test(text)) return "day";
  if (/per-minute limit|ExtractionBusy|\b429\b|rate limit/i.test(text)) return "minute";
  return null;
}

export interface ScenarioRun {
  scenarioId: string;
  category: Scenario["category"];
  repeat: number;
  pass: boolean;
  scores: Score[];
  result: RunResult;
}

/** What a summary needs from a run: the scores and the run's cost, time and tokens. */
export type RunLike = Omit<ScenarioRun, "result"> & {
  result: Pick<RunResult, "latencyMs" | "firstToolMs" | "tokens" | "costUsd">;
};

export interface SuiteSummary {
  model: string;
  label: string;
  scenarios: number;
  repeats: number;
  runs: number;
  passRate: number;
  /** Pass rate of each repeat, for min and max across repeats. */
  repeatPassRates: number[];
  scorers: Record<ScorerName, { applicable: number; passed: number; rate: number }>;
  categories: Record<string, { runs: number; passed: number; rate: number }>;
  latency: { p50: number; p95: number; firstToolP50: number | null };
  tokens: { input: number; output: number; reasoning: number; total: number };
  costUsd: { total: number | null; perScenario: number | null; per1000Quotes: number | null };
  failures: Array<{ scenarioId: string; repeat: number; scorers: string[]; detail: string[] }>;
}

const pct = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : 0);
const quantile = (xs: number[], q: number) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))]!;
};

export async function runSuite(opts: {
  scenarios: Scenario[];
  model: EvalModel;
  repeats?: number;
  /** Explicit work, in order; overrides scenarios x repeats. Used by the multi-day cycle. */
  items?: Array<{ scenario: Scenario; repeat: number }>;
  /** Pause between scenarios. */
  delayMs?: number;
  label?: string;
  onRun?: (r: ScenarioRun) => void;
  /** Wait before rerunning a scenario that hit a per-minute limit. */
  limitWaitMs?: number;
  /** The model's free-tier pacer: a scenario starts only if today's share can hold it. */
  pacer?: Pacer;
}): Promise<{ runs: ScenarioRun[]; summary: SuiteSummary; stopped: string | null }> {
  const repeats = opts.repeats ?? 1;
  const items =
    opts.items ??
    Array.from({ length: repeats }, (_, i) =>
      opts.scenarios.map((scenario) => ({ scenario, repeat: i + 1 })),
    ).flat();
  const runs: ScenarioRun[] = [];
  const truths = new Map<string, Truth | null | Error>();
  for (const { scenario: s } of items) {
    if (truths.has(s.id)) continue;
    try {
      truths.set(s.id, truthFor(s));
    } catch (e) {
      truths.set(s.id, e as Error);
    }
  }
  let stopped: string | null = null;
  const startTokens = opts.pacer?.dayTokens ?? 0;
  for (const { scenario: s, repeat: rep } of items) {
    const o = truths.get(s.id);
    if (o instanceof Error) throw o; // a broken scenario is a bug in the suite, not a model failure
    const p = opts.pacer;
    if (p?.limits) {
      // The pacer's own count includes the extraction and is what the daily share is measured in.
      const mean = runs.length ? (p.dayTokens - startTokens) / runs.length : TOKENS_PER_SCENARIO;
      const left = p.remaining();
      if (left.tokens < Math.max(TOKENS_PER_SCENARIO, mean) * 1.3 || left.requests < 8) {
        stopped = "Today's free-tier share for this model is used; the cycle resumes tomorrow.";
        break;
      }
    }
    let result = await runScenario(s, o ?? null, opts.model, rep);
    // A provider rate limit is not a model failure: wait and run again; a daily cap stops this model.
    for (let tries = 0; providerLimit(result) === "minute" && tries < 3; tries++) {
      await new Promise((r) => setTimeout(r, opts.limitWaitMs ?? 65_000));
      result = await runScenario(s, o ?? null, opts.model, rep);
    }
    const limit = providerLimit(result);
    if (limit || p?.stopReason) {
      // The run was cut off by a quota, not by anything the model did: discard it.
      stopped =
        p?.stopReason ??
        (limit === "day"
          ? "The provider's daily limit was reached; the cycle resumes tomorrow."
          : "The provider kept refusing with its rate limit; the cycle resumes on the next run.");
      break;
    }
    const { pass, scores } = scoreRun(s, o ?? null, result);
    const run: ScenarioRun = {
      scenarioId: s.id,
      category: s.category,
      repeat: rep,
      pass,
      scores,
      result,
    };
    runs.push(run);
    opts.onRun?.(run);
    if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
  }
  return {
    runs,
    stopped,
    summary: summarize(
      opts.model.id,
      opts.label ?? opts.model.id,
      new Set(items.map((i) => i.scenario.id)).size,
      repeats,
      runs,
    ),
  };
}

export function summarize(
  model: string,
  label: string,
  scenarios: number,
  repeats: number,
  runs: RunLike[],
): SuiteSummary {
  const scorers = Object.fromEntries(
    SCORERS.map((name) => {
      const xs = runs.flatMap((r) => r.scores.filter((s) => s.scorer === name && s.applicable));
      const passed = xs.filter((s) => s.pass).length;
      return [name, { applicable: xs.length, passed, rate: pct(passed, xs.length) }];
    }),
  ) as SuiteSummary["scorers"];
  const categories: SuiteSummary["categories"] = {};
  for (const c of CATEGORIES) {
    const xs = runs.filter((r) => r.category === c);
    if (xs.length) {
      const passed = xs.filter((r) => r.pass).length;
      categories[c] = { runs: xs.length, passed, rate: pct(passed, xs.length) };
    }
  }
  const repeatPassRates = Array.from({ length: repeats }, (_, i) => {
    const xs = runs.filter((r) => r.repeat === i + 1);
    return pct(xs.filter((r) => r.pass).length, xs.length);
  });
  const sum = (f: (r: RunLike["result"]) => number) => runs.reduce((a, r) => a + f(r.result), 0);
  const tokens = {
    input: sum((r) => r.tokens.input),
    output: sum((r) => r.tokens.output),
    reasoning: sum((r) => r.tokens.reasoning),
    total: sum((r) => r.tokens.total),
  };
  const costs = runs.map((r) => r.result.costUsd);
  const total = costs.every((c) => c !== null) ? costs.reduce((a, c) => a + (c ?? 0), 0) : null;
  const firstTool = runs.map((r) => r.result.firstToolMs).filter((x): x is number => x !== null);
  return {
    model,
    label,
    scenarios,
    repeats,
    runs: runs.length,
    passRate: pct(runs.filter((r) => r.pass).length, runs.length),
    repeatPassRates,
    scorers,
    categories,
    latency: {
      p50: quantile(
        runs.map((r) => r.result.latencyMs),
        0.5,
      ),
      p95: quantile(
        runs.map((r) => r.result.latencyMs),
        0.95,
      ),
      firstToolP50: firstTool.length ? quantile(firstTool, 0.5) : null,
    },
    tokens,
    costUsd: {
      total,
      perScenario: total === null || !runs.length ? null : total / runs.length,
      per1000Quotes: total === null || !runs.length ? null : (total / runs.length) * 1000,
    },
    failures: runs
      .filter((r) => !r.pass)
      .map((r) => ({
        scenarioId: r.scenarioId,
        repeat: r.repeat,
        scorers: r.scores.filter((s) => s.applicable && !s.pass).map((s) => s.scorer),
        detail: r.scores.flatMap((s) => (s.applicable && !s.pass ? s.detail.slice(0, 3) : [])),
      })),
  };
}

/** The results table for a terminal or a CI job summary. */
export function markdownReport(s: SuiteSummary): string {
  const lines = [
    `### ${s.label}`,
    "",
    `${s.scenarios} scenarios x ${s.repeats} = ${s.runs} runs. Pass rate **${s.passRate}%**` +
      (s.repeats > 1
        ? ` (repeats ${Math.min(...s.repeatPassRates)}% to ${Math.max(...s.repeatPassRates)}%)`
        : "") +
      ".",
    "",
    "| Scorer | Passed | Rate |",
    "| --- | --: | --: |",
    ...SCORERS.map(
      (n) => `| ${n} | ${s.scorers[n].passed}/${s.scorers[n].applicable} | ${s.scorers[n].rate}% |`,
    ),
    "",
    "| Category | Passed | Rate |",
    "| --- | --: | --: |",
    ...Object.entries(s.categories).map(
      ([c, v]) => `| ${c} | ${v.passed}/${v.runs} | ${v.rate}% |`,
    ),
    "",
    `Latency p50 ${s.latency.p50} ms, p95 ${s.latency.p95} ms. Tokens ${s.tokens.total.toLocaleString("en-US")} (input ${s.tokens.input.toLocaleString("en-US")}, output ${s.tokens.output.toLocaleString("en-US")}, reasoning ${s.tokens.reasoning.toLocaleString("en-US")}).` +
      (s.costUsd.total !== null
        ? ` Estimated cost ${s.costUsd.total.toFixed(4)} USD, ${s.costUsd.per1000Quotes?.toFixed(2)} USD per 1,000 quotes.`
        : ""),
  ];
  if (s.failures.length) {
    lines.push("", "| Failing scenario | Scorers | First reasons |", "| --- | --- | --- |");
    for (const f of s.failures.slice(0, 40))
      lines.push(
        `| ${f.scenarioId} (run ${f.repeat}) | ${f.scorers.join(", ")} | ${f.detail.join("; ").replace(/\|/g, "/")} |`,
      );
  }
  return lines.join("\n");
}
