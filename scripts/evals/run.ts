import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { createGateway } from "ai";
import { createGroq } from "@ai-sdk/groq";
import { CHAT } from "@/lib/chat/config";
import { createMockChatModel } from "@/lib/chat/mock-model";
import { MODEL_PRICES, PRICES_AS_OF } from "@/lib/chat/model-prices";
import { outputModeFor } from "@/lib/dealdesk/extract";
import {
  buildResults,
  MATRIX_MODELS,
  MATRIX_REPEATS,
  modelResult,
  modelSlug,
  type EvalResults,
  type ModelKind,
  type ModelResult,
} from "@/lib/evals/results";
import type { EvalModel } from "@/lib/evals/runner";
import {
  HELDOUT_DIR,
  loadScenarios,
  markdownReport,
  projectedCostUsd,
  projectedTokens,
  runSuite,
  type ScenarioRun,
} from "@/lib/evals/suite";

/**
 * The eval runner. Mock mode runs every scenario through the real pipeline with the scripted model: a
 * free, deterministic check of the harness, tools, truth and scorers, not a measure of any model. Live
 * mode calls Groq with GROQ_EVAL_API_KEY (never the chat key, so evals cannot spend the visitors' budget)
 * and refuses to start when the projected tokens exceed --max-tokens. `--model matrix` runs the compared
 * models; `--reference <id>` adds one model through the AI Gateway when AI_GATEWAY_API_KEY is set.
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
}

function plan(spec: string): Planned[] {
  if (spec === "mock")
    return [
      {
        m: { id: "mock", model: createMockChatModel() },
        kind: "scripted",
        name: "Scripted model",
        label: "harness check, scripted model",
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
  const groq = createGroq({ apiKey: key });
  return ids.map((id) => {
    const price = MODEL_PRICES[id];
    if (!price) throw new Error(`${id} is not in lib/chat/model-prices.ts; add its price first.`);
    return { m: { id, model: groq(id) }, kind: "live", name: price.name, label: price.name };
  });
}

function reference(): Planned | null {
  const id = str("reference", "");
  if (!id) return null;
  const key = process.env.AI_GATEWAY_API_KEY;
  if (!key) {
    console.warn("--reference ignored: AI_GATEWAY_API_KEY is not set.");
    return null;
  }
  return {
    m: { id, model: createGateway({ apiKey: key })(id) },
    kind: "reference",
    name: id,
    label: "reference, not deployed",
  };
}

const passLine = (r: ScenarioRun) =>
  `${r.pass ? "PASS" : "FAIL"} ${r.result.model} ${r.scenarioId}#${r.repeat}` +
  (r.pass
    ? ""
    : `  ${r.scores
        .filter((s) => s.applicable && !s.pass)
        .map((s) => `${s.scorer}: ${s.detail.slice(0, 2).join("; ")}`)
        .join(" | ")}`);

function comparisonTable(r: EvalResults): string {
  const money = (x: number | null, d = 4) => (x === null ? "n/a" : `$${x.toFixed(d)}`);
  return [
    `### Model comparison (${r.kind === "harness" ? "harness check, scripted model" : "live"})`,
    "",
    "| Model | Pass rate | Repeats min to max | safety | price_exact | p50 / p95 ms | Cost per scenario | Per 1,000 quotes |",
    "| --- | --: | --: | --: | --: | --: | --: | --: |",
    ...r.models.map(
      (m) =>
        `| ${m.name}${m.kind === "reference" ? " (reference, not deployed)" : ""} | ${m.summary.passRate}% | ${Math.min(...m.summary.repeatPassRates)}% to ${Math.max(...m.summary.repeatPassRates)}% | ${m.summary.scorers.safety.rate}% | ${m.summary.scorers.price_exact.rate}% | ${m.summary.latency.p50} / ${m.summary.latency.p95} | ${money(m.summary.costUsd.perScenario)} | ${money(m.summary.costUsd.per1000Quotes, 2)} |`,
    ),
    "",
    `Prices as of ${r.pricesAsOf}. Recommendation: ${r.recommendation.reason}`,
  ].join("\n");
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
  const repeats = num("repeats", spec === "matrix" ? MATRIX_REPEATS : 1);
  const heldout = args["with-heldout"] && set === "public" ? loadScenarios(HELDOUT_DIR) : [];

  if (live) {
    const liveCount = models.filter((p) => p.kind !== "scripted").length;
    const per = projectedTokens(scenarios.length, repeats) + projectedTokens(heldout.length, 1);
    const tokens = per * liveCount;
    const max = num("max-tokens", 200_000);
    const costs = models
      .map((p) => `${p.m.id} ${projectedCostUsd(p.m.id, per)?.toFixed(4) ?? "n/a"} USD`)
      .join(", ");
    console.log(
      `Projected: ${liveCount} model(s) x ${scenarios.length} scenarios x ${repeats} repeats` +
        (heldout.length ? ` + ${heldout.length} held-out` : "") +
        ` = about ${tokens.toLocaleString("en-US")} tokens (estimate; ${costs}). Limit ${max.toLocaleString("en-US")}.`,
    );
    if (tokens > max) throw new Error(`Projected tokens exceed --max-tokens ${max}; not starting.`);
  }

  const done: Array<{ result: ModelResult; runs: ScenarioRun[] }> = [];
  let report = "";
  for (const p of models) {
    const delayMs = num("delay-ms", p.kind === "scripted" ? 0 : 4000);
    const label = smoke ? `${p.label}, smoke` : p.label;
    const { runs, summary } = await runSuite({
      scenarios,
      model: p.m,
      repeats,
      delayMs,
      label,
      onRun: (r) => console.log(passLine(r)),
    });
    let held: ModelResult["heldout"] = null;
    if (heldout.length) {
      const h = await runSuite({ scenarios: heldout, model: p.m, repeats: 1, delayMs, label });
      held = {
        runs: h.summary.runs,
        passed: h.runs.filter((r) => r.pass).length,
        passRate: h.summary.passRate,
      };
    }
    const price = MODEL_PRICES[p.m.id];
    done.push({
      runs,
      result: modelResult({
        id: p.m.id,
        name: p.name,
        kind: p.kind,
        label,
        outputMode: p.kind === "scripted" ? "scripted" : outputModeFor(p.m.id),
        prices: price ? { input: price.input, output: price.output } : null,
        summary,
        heldout: held,
      }),
    });
    report += `${markdownReport(set === "heldout" ? { ...summary, failures: [] } : summary)}\n\n`;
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
  console.log(`\n${report}\n`);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${report}\n\n`);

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
    for (const t of traces) {
      const f = path.join(traceDir, t.path);
      mkdirSync(path.dirname(f), { recursive: true });
      writeFileSync(f, `${JSON.stringify(t.trace, null, 2)}\n`);
    }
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
