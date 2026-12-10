import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { MODEL_PRICES } from "@/lib/chat/model-prices";
import { truthFor, type Truth } from "./truth";
import { runScenario, type EvalModel } from "./runner";
import { CATEGORIES, scenarioSchema, type Scenario } from "./scenario";
import { scoreRun } from "./scorers";
import { SCORERS, type RunResult, type Score, type ScorerName } from "./types";

/** Loading, running and summarizing a set of scenarios. */

export const SCENARIO_DIR = path.join(process.cwd(), "evals/scenarios");
export const HELDOUT_DIR = path.join(process.cwd(), "evals/heldout");

/** Reads and validates every scenario in a folder. Ids must be unique. */
export function loadScenarios(dir: string = SCENARIO_DIR): Scenario[] {
  let files: string[];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith(".json"));
  } catch {
    return [];
  }
  const out: Scenario[] = [];
  for (const f of files.sort()) {
    const raw = JSON.parse(readFileSync(path.join(dir, f), "utf8")) as unknown;
    const list = Array.isArray(raw) ? raw : [raw];
    for (const item of list) {
      const r = scenarioSchema.safeParse(item);
      if (!r.success)
        throw new Error(
          `${f}: ${(item as { id?: string }).id ?? "?"}: ${r.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`,
        );
      out.push(r.data);
    }
  }
  const ids = out.map((s) => s.id);
  const dup = ids.find((id, i) => ids.indexOf(id) !== i);
  if (dup) throw new Error(`Duplicate scenario id ${dup}`);
  return out;
}

/**
 * Tokens one scenario may use, for the live budget check: the extraction (about 2,500 in and up to
 * 2,000 out) and a three-step turn (about 3,500 in and 600 out per step). Refined from real runs.
 */
export const TOKENS_PER_SCENARIO = 17_000;

export function projectedTokens(scenarios: number, repeats: number): number {
  return scenarios * repeats * TOKENS_PER_SCENARIO;
}

export function projectedCostUsd(modelId: string, tokens: number): number | null {
  const p = MODEL_PRICES[modelId];
  // Most of a run is input; price four fifths of it as input and the rest as output.
  return p ? (tokens * (0.8 * p.input + 0.2 * p.output)) / 1_000_000 : null;
}

export interface ScenarioRun {
  scenarioId: string;
  category: Scenario["category"];
  repeat: number;
  pass: boolean;
  scores: Score[];
  result: RunResult;
}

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
  /** Pause between scenarios, to stay under provider per-minute limits. */
  delayMs?: number;
  label?: string;
  onRun?: (r: ScenarioRun) => void;
}): Promise<{ runs: ScenarioRun[]; summary: SuiteSummary }> {
  const repeats = opts.repeats ?? 1;
  const runs: ScenarioRun[] = [];
  const truths = new Map<string, Truth | null | Error>();
  for (const s of opts.scenarios) {
    try {
      truths.set(s.id, truthFor(s));
    } catch (e) {
      truths.set(s.id, e as Error);
    }
  }
  for (let rep = 1; rep <= repeats; rep++) {
    for (const s of opts.scenarios) {
      const o = truths.get(s.id);
      if (o instanceof Error) throw o; // a broken scenario is a bug in the suite, not a model failure
      const result = await runScenario(s, o ?? null, opts.model, rep);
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
  }
  return {
    runs,
    summary: summarize(
      opts.model.id,
      opts.label ?? opts.model.id,
      opts.scenarios.length,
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
  runs: ScenarioRun[],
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
  const sum = (f: (r: RunResult) => number) => runs.reduce((a, r) => a + f(r.result), 0);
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
