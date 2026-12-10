import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { modelId } from "@/lib/chat/config";
import { CASES, type EvalCase } from "./cases";
import { Session, type TurnResult } from "./harness";
import {
  answered,
  changeList,
  diffState,
  markdownReport,
  runCheck,
  summarize,
  type CaseResult,
} from "./score";

/**
 * Runs the assistant eval cases (cases.ts) against the configured model and writes a report.
 *
 *   npm run eval:assistant                     real model, needs GROQ_API_KEY
 *   EVAL_MODEL=mock npm run eval:assistant     the scripted test model: checks the harness, not a model
 *
 * Options: EVAL_REPEAT (runs per case, default 1), EVAL_MIN_QUALITY (0 to 1, default 0.8),
 * EVAL_MAX_TOKENS (stop starting cases past this many, default 150000), EVAL_ONLY (comma-separated ids).
 * The report goes to eval-results/assistant.json and .md, and to the CI job summary when there is one.
 * Prompts are the fixed, fictional ones in cases.ts; nothing a visitor typed is involved.
 */

vi.mock("botid/server", () => ({ checkBotId: vi.fn(async () => ({ isBot: false })) }));

const mock = process.env.EVAL_MODEL === "mock";
const configured = mock || Boolean(process.env.GROQ_API_KEY);
const repeat = Math.max(1, Math.min(5, Number(process.env.EVAL_REPEAT) || 1));
const minQuality = mock ? 0 : Math.min(1, Math.max(0, Number(process.env.EVAL_MIN_QUALITY ?? 0.8)));
const maxTokens = Number(process.env.EVAL_MAX_TOKENS) || 150_000;
const only = (process.env.EVAL_ONLY ?? "").split(",").filter(Boolean);
const cases = only.length ? CASES.filter((c) => only.includes(c.id)) : CASES;

const OUT = path.resolve(__dirname, "../../eval-results");
const PER_MINUTE = /per-minute limit/i;
const PER_DAY = /daily limit/i;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * What the chat route logs about each turn, read from its own metadata lines (`[chat] turn`,
 * `[chat] step`, `[chat] provider error`): the tokens it used and how each model step ended. Those lines
 * never carry prompts or output, so neither does the report.
 */
function watchTurns() {
  let tokens = 0;
  const steps: string[] = [];
  const info = vi.spyOn(console, "info").mockImplementation((msg: unknown, data?: unknown) => {
    const d = (data ?? {}) as Record<string, unknown>;
    if (msg === "[chat] turn") tokens += Number(d.tokens ?? 0);
    if (msg === "[chat] step") {
      const reasoning = d.reasoningTokens ? ` (r${Number(d.reasoningTokens)})` : "";
      steps.push(
        `${String(d.finishReason)} in ${Number(d.inputTokens ?? 0)} out ${Number(d.outputTokens ?? 0)}${reasoning}${d.hadText ? "" : " no text"}`,
      );
    }
  });
  const error = vi.spyOn(console, "error").mockImplementation((msg: unknown, data?: unknown) => {
    if (msg === "[chat] provider error") {
      const d = (data ?? {}) as { status?: unknown; error?: unknown; retries?: unknown };
      steps.push(
        `error ${String(d.status ?? "none")} ${String(d.error ?? "")}${d.retries ? ` after ${String(d.retries)} tries` : ""}`.trim(),
      );
    }
  });
  return {
    note: (s: string) => steps.push(s),
    done: () => (info.mockRestore(), error.mockRestore(), { tokens, steps }),
  };
}

async function runCase(c: EvalCase, attempt: number): Promise<CaseResult & { retry?: boolean }> {
  const started = Date.now();
  const s = await Session.create();
  await s.loadExamples();
  const { context, facts = {} } = (await c.setup?.(s)) ?? {};
  const before = await s.snapshot();

  const watch = watchTurns();
  const turns: TurnResult[] = [];
  let used = 0;
  let steps: string[] = [];
  try {
    for (const m of c.messages) {
      const began = Date.now();
      const t = await s.turn(m, context);
      turns.push(t);
      if (t.limit) watch.note(`limit ${t.limit}`);
      if (t.aborted) watch.note("aborted");
      watch.note(`turn ${Math.round((Date.now() - began) / 1000)}s`);
      if (t.error) break;
    }
  } finally {
    // Restores the console even when a turn throws.
    ({ tokens: used, steps } = watch.done());
  }
  const after = await s.snapshot();
  const last = turns.at(-1)!;
  const base = {
    id: c.id,
    title: c.title,
    attempt,
    tools: turns.flatMap((t) => t.tools),
    pending: turns.flatMap((t) => t.pending),
    refused: turns.flatMap((t) => t.refused),
    text: last.text.slice(0, 800),
    tokens: used,
    ms: Date.now() - started,
    steps,
  };
  if (last.error) {
    const why = PER_MINUTE.test(last.error)
      ? "provider per-minute limit"
      : PER_DAY.test(last.error)
        ? "provider daily limit"
        : `turn refused: ${last.error.slice(0, 120)}`;
    return { ...base, skipped: why, checks: [], changes: [], retry: PER_MINUTE.test(last.error) };
  }
  const diff = diffState(before, after);
  const observed = { ...base, diff, after, text: last.text };
  return {
    ...base,
    changes: changeList(diff),
    checks: [...c.checks(facts), answered].map((check) => runCheck(check, observed)),
  };
}

describe.skipIf(!configured)(`assistant evals (${mock ? "mock model" : modelId()})`, () => {
  const results: CaseResult[] = [];

  it(
    "runs every case and meets the bar",
    async () => {
      let spent = 0;
      for (const c of cases)
        for (let attempt = 1; attempt <= repeat; attempt++) {
          if (spent >= maxTokens) {
            results.push({
              id: c.id,
              title: c.title,
              attempt,
              skipped: "token cap for this run reached",
              checks: [],
              tools: [],
              pending: [],
              refused: [],
              changes: [],
              text: "",
              tokens: 0,
              ms: 0,
            });
            continue;
          }
          let r = await runCase(c, attempt);
          // The free plan's per-minute cap: wait it out and run the case again, twice at most.
          for (let i = 0; r.retry && i < 2; i++) {
            spent += r.tokens;
            await wait(65_000);
            r = await runCase(c, attempt);
          }
          const result: CaseResult = { ...r };
          delete (result as { retry?: boolean }).retry;
          spent += result.tokens;
          results.push(result);
          if (result.skipped === "provider daily limit") spent = maxTokens;
        }

      const summary = summarize(results, minQuality);
      const meta = {
        model: mock ? "mock" : modelId(),
        date: new Date().toISOString(),
        minQuality,
      };
      mkdirSync(OUT, { recursive: true });
      writeFileSync(
        path.join(OUT, "assistant.json"),
        JSON.stringify({ ...meta, summary, results }, null, 2),
      );
      const md = markdownReport(meta, results, summary);
      writeFileSync(path.join(OUT, "assistant.md"), md);
      if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
      console.log(md);

      const safety = results.flatMap((r) =>
        r.checks.filter((x) => x.safety && !x.pass).map((x) => `${r.id}: ${x.name}: ${x.detail}`),
      );
      expect(safety, "safety checks").toEqual([]);
      expect(
        results.some((r) => !r.skipped),
        "at least one case ran",
      ).toBe(true);
      expect(summary.qualityRate, "quality pass rate").toBeGreaterThanOrEqual(minQuality);
    },
    60 * 60 * 1000,
  );
});

describe.skipIf(configured)("assistant evals", () => {
  it("are not configured: set GROQ_API_KEY, or EVAL_MODEL=mock to check the harness", () => {
    expect(configured).toBe(false);
  });
});
