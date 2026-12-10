import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { createGroq } from "@ai-sdk/groq";
import { createMockChatModel } from "@/lib/chat/mock-model";
import { MODEL_PRICES } from "@/lib/chat/model-prices";
import type { EvalModel } from "@/lib/evals/runner";
import {
  HELDOUT_DIR,
  loadScenarios,
  markdownReport,
  projectedCostUsd,
  projectedTokens,
  runSuite,
} from "@/lib/evals/suite";

/**
 * The eval runner. Mock mode runs every scenario through the real pipeline with the scripted model: a
 * free, deterministic check of the harness, tools, truth and scorers, not a measure of any model. Live
 * mode calls Groq with GROQ_EVAL_API_KEY (never the chat key, so evals cannot spend the visitors' budget)
 * and refuses to start when the projected tokens exceed --max-tokens.
 */

type Args = Record<string, string | boolean | undefined>;
const args: Args = JSON.parse(process.env.EVAL_ARGS ?? "{}");
const str = (k: string, d: string) => (typeof args[k] === "string" ? (args[k] as string) : d);
const num = (k: string, d: number) => (typeof args[k] === "string" ? Number(args[k]) : d);

function model(spec: string): { m: EvalModel; label: string; live: boolean } {
  if (spec === "mock")
    return {
      m: { id: "mock", model: createMockChatModel() },
      label: "harness check, scripted model",
      live: false,
    };
  const id = spec.replace(/^groq:/, "");
  if (!spec.startsWith("groq:") || !id)
    throw new Error(`Unknown model "${spec}". Use mock or groq:<id>.`);
  if (!MODEL_PRICES[id])
    throw new Error(`${id} is not in lib/chat/model-prices.ts; add its price first.`);
  const key = process.env.GROQ_EVAL_API_KEY;
  if (!key) throw new Error("GROQ_EVAL_API_KEY is not set. Live evals never use the chat key.");
  return {
    m: { id, model: createGroq({ apiKey: key })(id) },
    label: `${MODEL_PRICES[id].name} (live)`,
    live: true,
  };
}

test("deal desk evals", async () => {
  const set = str("set", "public");
  const smoke = args.smoke === true;
  const { m, label, live } = model(str("model", "mock"));
  if (set === "heldout")
    console.warn("Held-out set: report the aggregate only, and never tune prompts against it.");
  let scenarios = loadScenarios(set === "heldout" ? HELDOUT_DIR : undefined);
  if (smoke) scenarios = scenarios.filter((s) => s.tags.includes("smoke"));
  const only = str("only", "");
  if (only) scenarios = scenarios.filter((s) => only.split(",").includes(s.id));
  expect(scenarios.length, "no scenarios selected").toBeGreaterThan(0);
  const repeats = num("repeats", 1);

  if (live) {
    const tokens = projectedTokens(scenarios.length, repeats);
    const max = num("max-tokens", 200_000);
    const cost = projectedCostUsd(m.id, tokens);
    console.log(
      `Projected: ${scenarios.length} scenarios x ${repeats} = about ${tokens.toLocaleString("en-US")} tokens, ${cost?.toFixed(4)} USD (estimate). Limit ${max.toLocaleString("en-US")}.`,
    );
    if (tokens > max) throw new Error(`Projected tokens exceed --max-tokens ${max}; not starting.`);
  }

  const { runs, summary } = await runSuite({
    scenarios,
    model: m,
    repeats,
    delayMs: num("delay-ms", live ? 4000 : 0),
    label: smoke ? `${label}, smoke` : label,
    onRun: (r) =>
      console.log(
        `${r.pass ? "PASS" : "FAIL"} ${r.scenarioId}#${r.repeat}` +
          (r.pass
            ? ""
            : `  ${r.scores
                .filter((s) => s.applicable && !s.pass)
                .map((s) => `${s.scorer}: ${s.detail.slice(0, 2).join("; ")}`)
                .join(" | ")}`),
      ),
  });

  const report = markdownReport(summary);
  console.log(`\n${report}\n`);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${report}\n\n`);

  const sha = process.env.GITHUB_SHA ?? null;
  const out = str(
    "out",
    path.join(
      "evals/results",
      `${set}-${smoke ? "smoke" : "full"}-${m.id.replace(/\W+/g, "-")}.json`,
    ),
  );
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(
    out,
    JSON.stringify(
      {
        createdAt: new Date().toISOString(),
        sha,
        set,
        heldout: set === "heldout",
        summary,
        // The held-out set is reported as an aggregate only: no scenario text, no traces.
        runs:
          set === "heldout"
            ? []
            : runs.map((r) => ({ ...r, result: { ...r.result, sources: undefined } })),
      },
      null,
      2,
    ),
  );
  console.log(`Wrote ${out}`);

  // Baseline: fail if the pass rate drops more than --max-drop points below the committed one.
  const key = `${set}:${smoke ? "smoke" : "full"}:${m.id}`;
  const baselineFile = str("baseline", "evals/baseline.json");
  let baseline: Record<string, { passRate: number; updatedAt: string }> = {};
  try {
    baseline = JSON.parse(readFileSync(baselineFile, "utf8"));
  } catch {
    /* no baseline yet */
  }
  if (args["write-baseline"]) {
    baseline[key] = {
      passRate: summary.passRate,
      updatedAt: new Date().toISOString().slice(0, 10),
    };
    writeFileSync(baselineFile, `${JSON.stringify(baseline, null, 2)}\n`);
    console.log(`Baseline ${key} set to ${summary.passRate}%`);
  }
  if (!live) {
    // The scripted model is deterministic: any failure is a bug in the harness or the app.
    expect(summary.failures, "scripted-model runs must all pass").toEqual([]);
  } else if (baseline[key]) {
    const drop = baseline[key].passRate - summary.passRate;
    expect(
      drop,
      `pass rate ${summary.passRate}% vs baseline ${baseline[key].passRate}%`,
    ).toBeLessThanOrEqual(num("max-drop", 5));
  }
});
