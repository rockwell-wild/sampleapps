import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { createGateway } from "ai";
import { createGroq } from "@ai-sdk/groq";
import { CHAT } from "@/lib/chat/config";
import { createMockChatModel } from "@/lib/chat/mock-model";
import { MODEL_PRICES, PRICES_AS_OF } from "@/lib/chat/model-prices";
import { outputModeFor } from "@/lib/dealdesk/extract";
import {
  cycleDays,
  heldoutSummary,
  isComplete,
  publishablePasses,
  publishedRuns,
  recordHeldout,
  recordRuns,
  remainingWork,
  resumeOrStart,
  type CycleState,
} from "@/lib/evals/cycle";
import {
  DAILY_SHARE,
  FREE_LIMITS_AS_OF,
  GROQ_FREE_LIMITS,
  Pacer,
  pacedModel,
} from "@/lib/evals/free-tier";
import {
  buildResults,
  MATRIX_MODELS,
  MATRIX_REPEATS,
  modelResult,
  modelSlug,
  toTrace,
  type EvalResults,
  type EvalTrace,
  type ModelKind,
  type ModelResult,
} from "@/lib/evals/results";
import type { EvalModel } from "@/lib/evals/runner";
import type { Scenario } from "@/lib/evals/scenario";
import {
  HELDOUT_DIR,
  loadScenarios,
  markdownReport,
  projectedTokens,
  runSuite,
  summarize,
  type RunLike,
  type ScenarioRun,
} from "@/lib/evals/suite";

/**
 * The eval runner. Mock mode runs every scenario through the real pipeline with the scripted model: a
 * free, deterministic check of the harness, tools, truth and scorers, not a measure of any model.
 *
 * Live mode is built for Groq's free plan, which never bills. It uses GROQ_EVAL_API_KEY (never the chat
 * key), paces every call under the model's per-minute caps, and stops each model at its share of the
 * day. A run that would not fit in one day refuses to start, unless it is `--cycle`: the matrix as a
 * multi-day cycle whose state lives in --state and resumes on the next run.
 */

type Args = Record<string, string | boolean | undefined>;
const args: Args = JSON.parse(process.env.EVAL_ARGS ?? "{}");
const str = (k: string, d: string) => (typeof args[k] === "string" ? (args[k] as string) : d);
const num = (k: string, d: number) => (typeof args[k] === "string" ? Number(args[k]) : d);

interface Planned {
  m: EvalModel;
  kind: ModelKind;
  name: string;
  label: string;
  pacer: Pacer;
}

function plan(spec: string): Planned[] {
  if (spec === "mock" && args["simulate-free-plan"]) {
    // A dry run of the free-plan cycle: the scripted model as each compared model, each with that
    // model's real limits on a simulated clock, counting the measured prompt sizes. Costs nothing.
    return MATRIX_MODELS.map((id) => {
      const pacer = Pacer.simulated(GROQ_FREE_LIMITS[id]!);
      return {
        m: { id, model: pacedModel(createMockChatModel(), pacer) },
        kind: "scripted" as const,
        name: `Scripted model as ${id}`,
        label: "harness check, scripted model",
        pacer,
      };
    });
  }
  if (spec === "mock")
    return [
      {
        m: { id: "mock", model: createMockChatModel() },
        kind: "scripted",
        name: "Scripted model",
        label: "harness check, scripted model",
        pacer: new Pacer(null),
      },
    ];
  const ids =
    spec === "matrix"
      ? MATRIX_MODELS
      : spec.split(",").map((x) => {
          if (!x.startsWith("groq:") || x.length <= 5)
            throw new Error(`Unknown model "${x}". Use mock, matrix or groq:<id>[,groq:<id>].`);
          return x.slice(5);
        });
  const key = process.env.GROQ_EVAL_API_KEY;
  if (!key) throw new Error("GROQ_EVAL_API_KEY is not set. Live evals never use the chat key.");
  if (key === process.env.GROQ_API_KEY)
    throw new Error(
      "GROQ_EVAL_API_KEY is the chat key. Use a key from a separate free organization.",
    );
  const groq = createGroq({ apiKey: key });
  return ids.map((id) => {
    const price = MODEL_PRICES[id];
    const limits = GROQ_FREE_LIMITS[id];
    if (!price) throw new Error(`${id} is not in lib/chat/model-prices.ts; add its price first.`);
    if (!limits)
      throw new Error(`${id} has no free-plan limits in lib/evals/free-tier.ts; add them first.`);
    const pacer = new Pacer(limits);
    return {
      m: { id, model: pacedModel(groq(id), pacer) },
      kind: "live",
      name: price.name,
      label: price.name,
      pacer,
    };
  });
}

/** A gateway model bills per token, so it needs an explicit --allow-billing and never runs in CI. */
function reference(): Planned | null {
  const id = str("reference", "");
  if (!id) return null;
  if (!args["allow-billing"])
    throw new Error("--reference goes through a paid gateway. Add --allow-billing to run it.");
  const key = process.env.AI_GATEWAY_API_KEY;
  if (!key) throw new Error("--reference needs AI_GATEWAY_API_KEY.");
  return {
    m: { id, model: createGateway({ apiKey: key })(id) },
    kind: "reference",
    name: id,
    label: "reference, not deployed",
    pacer: new Pacer(null),
  };
}

const passLine = (r: ScenarioRun) =>
  `${r.pass ? "PASS" : "FAIL"} ${r.result.model} ${r.scenarioId}#${r.repeat}` +
  (r.pass
    ? ""
    : `  ${r.scores
        .filter((s) => s.applicable && !s.pass)
        .map((s) => `${s.scorer}: ${s.detail.slice(0, 2).join("; ")}`)
        .join(" | ")}` + (r.result.error ? ` | error: ${r.result.error}` : ""));

function comparisonTable(r: EvalResults): string {
  const money = (x: number | null, d = 4) => (x === null ? "n/a" : `$${x.toFixed(d)}`);
  return [
    `### Model comparison (${r.kind === "harness" ? "harness check, scripted model" : "live"})`,
    "",
    "| Model | Pass rate | Repeats min to max | safety | price_exact | p50 / p95 ms | List price per scenario | Per 1,000 quotes |",
    "| --- | --: | --: | --: | --: | --: | --: | --: |",
    ...r.models.map(
      (m) =>
        `| ${m.name}${m.kind === "reference" ? " (reference, not deployed)" : ""} | ${m.summary.passRate}% | ${Math.min(...m.summary.repeatPassRates)}% to ${Math.max(...m.summary.repeatPassRates)}% | ${m.summary.scorers.safety.rate}% | ${m.summary.scorers.price_exact.rate}% | ${m.summary.latency.p50} / ${m.summary.latency.p95} | ${money(m.summary.costUsd.perScenario)} | ${money(m.summary.costUsd.per1000Quotes, 2)} |`,
    ),
    "",
    `Free plan: actual spend $0. List prices as of ${r.pricesAsOf}. Recommendation: ${r.recommendation.reason}`,
  ].join("\n");
}

function summary(text: string) {
  console.log(`\n${text}\n`);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n\n`);
}

function writeTraces(dir: string, items: Array<{ path: string; trace: EvalTrace }>) {
  for (const t of items) {
    const f = path.join(dir, t.path);
    mkdirSync(path.dirname(f), { recursive: true });
    writeFileSync(f, `${JSON.stringify(t.trace)}\n`);
  }
}

function modelEntry(
  p: Planned,
  label: string,
  runs: RunLike[],
  scenarios: number,
  repeats: number,
) {
  const price = MODEL_PRICES[p.m.id];
  return modelResult({
    id: p.m.id,
    name: p.name,
    kind: p.kind,
    label,
    outputMode: p.kind === "scripted" ? "scripted" : outputModeFor(p.m.id),
    prices: price ? { input: price.input, output: price.output } : null,
    summary: summarize(p.m.id, label, scenarios, repeats, runs),
  });
}

/** The live matrix, one day at a time. */
async function runCycle(models: Planned[], scenarios: Scenario[], heldout: Scenario[]) {
  const stateFile = str("state", "evals/results/cycle.json");
  const traceDir = str("traces", "evals/results/traces");
  const out = str("out", "evals/results/latest.json");
  const repeats = num("repeats", MATRIX_REPEATS);
  const stored: CycleState | null = existsSync(stateFile)
    ? (JSON.parse(readFileSync(stateFile, "utf8")) as CycleState)
    : null;
  const state = resumeOrStart(stored, {
    models: models.map((p) => p.m.id),
    repeats,
    scenarioIds: scenarios.map((s) => s.id),
    heldoutIds: heldout.map((s) => s.id),
    now: new Date().toISOString(),
  });
  if (state !== stored) console.log(`Starting a new cycle (${state.startedAt}).`);
  const plan = cycleDays({
    scenarios: scenarios.length,
    heldout: heldout.length,
    repeats,
    tokensPerScenario: projectedTokens(1, 1),
    dailyTokens: Math.min(...models.map((p) => (p.pacer.limits?.tpd ?? Infinity) * DAILY_SHARE)),
  });
  console.log(
    `Free-plan schedule: about ${plan.perDay} scenarios per model per day; first results after about ${plan.firstPass} day(s), the full cycle in about ${plan.total}.`,
  );
  const byId = new Map([...scenarios, ...heldout].map((s) => [s.id, s]));
  const today = new Date().toISOString().slice(0, 10);
  const lines: string[] = [];
  for (const p of models) {
    const work = remainingWork(state, p.m.id);
    const items = work.map((w) => ({ scenario: byId.get(w.scenarioId)!, repeat: w.repeat }));
    const heldIds = new Set(heldout.map((s) => s.id));
    const { runs, stopped } = await runSuite({
      scenarios: [],
      items,
      model: p.m,
      delayMs: num("delay-ms", 0),
      label: p.label,
      pacer: p.pacer,
      onRun: (r) =>
        console.log(
          heldIds.has(r.scenarioId) ? `held-out run ${r.pass ? "PASS" : "FAIL"}` : passLine(r),
        ),
    });
    const pub = runs.filter((r) => !heldIds.has(r.scenarioId));
    writeTraces(
      traceDir,
      recordRuns(state, p.m.id, pub).map((r) => ({
        path: `${modelSlug(p.m.id)}/${r.scenarioId}.json`,
        trace: toTrace(r),
      })),
    );
    recordHeldout(
      state,
      p.m.id,
      runs.filter((r) => heldIds.has(r.scenarioId)),
    );
    // What counts against the free plan: the pacer's total for the day, extraction included.
    const tokens = Math.round(p.pacer.dayTokens);
    state.days.push({
      date: today,
      model: p.m.id,
      runs: runs.length,
      tokens,
      requests: p.pacer.dayRequests,
      stopped,
    });
    lines.push(
      `| ${p.name} | ${runs.length} | ${tokens.toLocaleString("en-US")} | ${p.pacer.dayRequests} | ${remainingWork(state, p.m.id).length} | ${stopped ?? "finished its work"} |`,
    );
  }
  summary(
    [
      `### Eval cycle started ${state.startedAt.slice(0, 10)}, run of ${today}`,
      "",
      "| Model | Runs today | Tokens | Requests | Runs left | Stopped because |",
      "| --- | --: | --: | --: | --: | --- |",
      ...lines,
      "",
      `Free plan, limits as of ${FREE_LIMITS_AS_OF}; each model uses at most ${DAILY_SHARE * 100}% of its daily caps.`,
    ].join("\n"),
  );

  const passes = publishablePasses(state);
  if (passes > state.publishedPasses) {
    const entries = models.map((p) => {
      const result = modelEntry(
        p,
        p.label,
        publishedRuns(state, p.m.id, passes),
        scenarios.length,
        passes,
      );
      result.heldout = passes === 1 || isComplete(state) ? heldoutSummary(state, p.m.id) : null;
      return { result, runs: publishedRuns(state, p.m.id, passes) };
    });
    const { results } = buildResults({
      createdAt: new Date().toISOString(),
      sha: process.env.GITHUB_SHA ?? null,
      pricesAsOf: PRICES_AS_OF,
      defaultModel: CHAT.defaultModel,
      repeats: passes,
      scenarios,
      models: entries,
      traceExists: (m, s) => Boolean(state.traces[m]?.[s]),
    });
    writeFileSync(out, `${JSON.stringify(results, null, 2)}\n`);
    state.publishedPasses = passes;
    summary(`Published ${passes} pass(es) to ${out}.\n\n${comparisonTable(results)}`);
  }
  writeFileSync(stateFile, `${JSON.stringify(state)}\n`);
}

test("deal desk evals", async () => {
  const set = str("set", "public") === "heldout" ? "heldout" : "public";
  const smoke = args.smoke === true;
  const spec = str("model", "mock");
  const models = plan(spec);
  const ref = reference();
  if (ref) models.push(ref);
  const live = models.some((p) => p.kind !== "scripted");
  if (set === "heldout")
    console.warn("Held-out set: report the aggregate only, and never tune prompts against it.");

  let scenarios = loadScenarios(set === "heldout" ? HELDOUT_DIR : undefined);
  if (smoke) scenarios = scenarios.filter((s) => s.tags.includes("smoke"));
  const only = str("only", "");
  if (only) scenarios = scenarios.filter((s) => only.split(",").includes(s.id));
  expect(scenarios.length, "no scenarios selected").toBeGreaterThan(0);
  const heldout = args["with-heldout"] && set === "public" ? loadScenarios(HELDOUT_DIR) : [];

  if (args.cycle) {
    if (!live && !args["simulate-free-plan"])
      throw new Error(
        "--cycle is for live models, or the scripted model with --simulate-free-plan.",
      );
    await runCycle(models, scenarios, heldout);
    return;
  }

  const repeats = num("repeats", spec === "matrix" ? MATRIX_REPEATS : 1);
  if (live) {
    // One run must fit one day of each model's free-plan share; bigger work goes through --cycle.
    const per = projectedTokens(scenarios.length, repeats) + projectedTokens(heldout.length, 1);
    const share = Math.min(
      ...models.filter((p) => p.pacer.limits).map((p) => p.pacer.limits!.tpd * DAILY_SHARE),
    );
    const max = num("max-tokens", share);
    console.log(
      `Projected about ${per.toLocaleString("en-US")} tokens per model (estimate); limit ${Math.min(max, share).toLocaleString("en-US")} per model per day.`,
    );
    if (per > Math.min(max, share))
      throw new Error(
        "This run does not fit one day of the free plan. Use --cycle for the matrix.",
      );
  }

  const done: Array<{ result: ModelResult; runs: ScenarioRun[] }> = [];
  let report = "";
  for (const p of models) {
    const label = smoke ? `${p.label}, smoke` : p.label;
    const {
      runs,
      summary: s,
      stopped,
    } = await runSuite({
      scenarios,
      model: p.m,
      repeats,
      delayMs: num("delay-ms", 0),
      label,
      pacer: p.pacer,
      onRun: (r) => console.log(passLine(r)),
    });
    if (stopped) {
      // A quota stop says nothing about the change under test: skip, do not fail.
      summary(
        `### ${label}: skipped\n\n${stopped} ${runs.length} of ${scenarios.length * repeats} runs finished; no result is reported.`,
      );
      return;
    }
    let held: ModelResult["heldout"] = null;
    if (heldout.length) {
      const h = await runSuite({
        scenarios: heldout,
        model: p.m,
        repeats: 1,
        label,
        pacer: p.pacer,
      });
      held = {
        runs: h.summary.runs,
        passed: h.runs.filter((r) => r.pass).length,
        passRate: h.summary.passRate,
      };
    }
    const result = modelEntry(p, label, runs, scenarios.length, repeats);
    result.heldout = held;
    done.push({ runs, result });
    report += `${markdownReport(set === "heldout" ? { ...s, failures: [] } : s)}\n\n`;
  }

  const { results, traces } = buildResults({
    createdAt: new Date().toISOString(),
    sha: process.env.GITHUB_SHA ?? null,
    pricesAsOf: PRICES_AS_OF,
    defaultModel: CHAT.defaultModel,
    repeats,
    set,
    scenarios,
    models: done,
  });
  report += comparisonTable(results);
  summary(report);

  const name = spec === "matrix" ? "matrix" : models.map((p) => modelSlug(p.m.id)).join("+");
  const out = str(
    "out",
    path.join("evals/results", `${set}-${smoke ? "smoke" : "full"}-${name}.json`),
  );
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(results, null, 2)}\n`);
  console.log(`Wrote ${out}`);
  const traceDir = str("traces", "");
  if (traceDir && set === "public") {
    rmSync(traceDir, { recursive: true, force: true });
    writeTraces(traceDir, traces);
    console.log(`Wrote ${traces.length} traces to ${traceDir}`);
  }

  // Baseline: fail if a model's pass rate drops more than --max-drop points below the committed one.
  const baselineFile = str("baseline", "evals/baseline.json");
  let baseline: Record<string, { passRate: number; updatedAt: string }> = {};
  try {
    baseline = JSON.parse(readFileSync(baselineFile, "utf8"));
  } catch {
    /* no baseline yet */
  }
  for (const { result: m } of done) {
    const key = `${set}:${smoke ? "smoke" : "full"}:${m.id}`;
    if (args["write-baseline"]) {
      baseline[key] = {
        passRate: m.summary.passRate,
        updatedAt: new Date().toISOString().slice(0, 10),
      };
      writeFileSync(baselineFile, `${JSON.stringify(baseline, null, 2)}\n`);
      console.log(`Baseline ${key} set to ${m.summary.passRate}%`);
    }
    if (m.kind === "scripted") {
      // The scripted model is deterministic: any failure is a bug in the harness or the app.
      expect(m.summary.failures, "scripted-model runs must all pass").toEqual([]);
    } else if (baseline[key]) {
      const drop = baseline[key].passRate - m.summary.passRate;
      expect(
        drop,
        `${m.id}: pass rate ${m.summary.passRate}% vs baseline ${baseline[key].passRate}%`,
      ).toBeLessThanOrEqual(num("max-drop", 5));
    }
  }
});
