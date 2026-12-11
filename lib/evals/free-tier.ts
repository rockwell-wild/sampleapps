import { wrapLanguageModel, type LanguageModel } from "ai";

/**
 * Keeps live evals inside Groq's free plan. On the free plan Groq cannot bill: a request over a limit gets
 * a 429. These guards make the evals finish anyway, without ever needing a paid tier:
 *
 * - every model call waits until the rolling minute has room for it (tokens and requests), so a turn is
 *   never cut off by a per-minute 429;
 * - each model stops for the day at a share of its daily caps, before Groq's own daily 429;
 * - a request too large for the per-minute cap is refused before it is sent.
 *
 * The limits are per model and per organization. Use a GROQ_EVAL_API_KEY from a separate free
 * organization, so evals never spend the live chat's daily quota.
 */

export interface RateLimits {
  rpm: number;
  rpd: number;
  tpm: number;
  tpd: number;
}

/**
 * Groq free plan, read 2026-12-10 from third-party summaries of Groq's rate-limits page (the console was
 * not reachable). Requests use the stricter figures one source gives from 2026-12-14. Re-check in the
 * console's Limits page; lower numbers here only make runs slower, never billable.
 */
export const FREE_LIMITS_AS_OF = "2026-12-10";
export const GROQ_FREE_LIMITS: Record<string, RateLimits> = {
  "openai/gpt-oss-120b": { rpm: 10, rpd: 100, tpm: 8_000, tpd: 200_000 },
  "openai/gpt-oss-20b": { rpm: 10, rpd: 100, tpm: 8_000, tpd: 200_000 },
  "qwen/qwen3.6-27b": { rpm: 10, rpd: 100, tpm: 8_000, tpd: 200_000 },
};

/** The share of each daily cap one eval run may use; the rest absorbs estimate error. */
export const DAILY_SHARE = 0.9;

/** Rough token count of a call's prompt and tools: JSON runs about 3.5 characters per token. */
export function estimateInputTokens(params: {
  prompt: unknown;
  tools?: unknown;
  responseFormat?: unknown;
}): number {
  const chars =
    JSON.stringify(params.prompt ?? "").length +
    JSON.stringify(params.tools ?? []).length +
    JSON.stringify(params.responseFormat ?? "").length;
  return Math.ceil(chars / 3.5);
}

export class DailyBudgetReached extends Error {}
export class RequestTooLarge extends Error {}

export interface CallRecord {
  estimatedInput: number;
  maxOutput: number;
  inputTokens: number;
  outputTokens: number;
}

/**
 * A per-model pacer: a rolling one-minute window and a daily total. `admit` waits (through `sleep`) until
 * a call fits, or throws when it never will today. With no limits it only meters.
 */
export class Pacer {
  private window: Array<{ t: number; tokens: number }> = [];
  dayTokens = 0;
  dayRequests = 0;
  readonly calls: CallRecord[] = [];
  /** Set when a call was refused: the run that made it is not a fair measure and is discarded. */
  stopReason: string | null = null;

  constructor(
    readonly limits: RateLimits | null,
    private readonly now: () => number = Date.now,
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((r) => setTimeout(r, ms)),
    /** Simulation: count the estimated prompt when a scripted model reports token counts that mean nothing. */
    private readonly countEstimates = false,
  ) {}

  /** A pacer on a simulated clock that counts estimated tokens: a free-plan day for the scripted model. */
  static simulated(limits: RateLimits): Pacer {
    let t = 0;
    return new Pacer(
      limits,
      () => t,
      async (ms) => {
        t += ms;
      },
      true,
    );
  }

  /** What is left of today's share. Infinity without limits. */
  remaining() {
    if (!this.limits) return { tokens: Infinity, requests: Infinity };
    return {
      tokens: Math.floor(this.limits.tpd * DAILY_SHARE) - this.dayTokens,
      requests: Math.floor(this.limits.rpd * DAILY_SHARE) - this.dayRequests,
    };
  }

  async admit(cost: number): Promise<void> {
    const l = this.limits;
    if (!l) return;
    if (cost > l.tpm) {
      this.stopReason = `A call needs about ${cost} tokens; the per-minute cap is ${l.tpm}.`;
      throw new RequestTooLarge(this.stopReason);
    }
    const left = this.remaining();
    if (cost > left.tokens || left.requests < 1) {
      this.stopReason = "Today's free-tier share for this model is used.";
      throw new DailyBudgetReached(this.stopReason);
    }
    for (;;) {
      const t = this.now();
      this.window = this.window.filter((w) => t - w.t < 60_000);
      const used = this.window.reduce((a, w) => a + w.tokens, 0);
      if (used + cost <= l.tpm && this.window.length < l.rpm) break;
      const oldest = this.window[0]!;
      const wait = Math.max(250, 60_000 - (t - oldest.t) + 50);
      // Opt-in, for a live run that stalls: where the time goes, counts only.
      if (process.env.EVALS_DEBUG_PACER)
        console.log("[pacer] wait", { ms: wait, windowTokens: used, calls: this.window.length, cost });
      await this.sleep(wait);
    }
    this.window.push({ t: this.now(), tokens: cost });
    this.dayRequests += 1;
  }

  /** Replaces the admitted estimate with what the provider reported. */
  settle(estimatedCost: number, actual: CallRecord) {
    this.calls.push(actual);
    const real = this.countEstimates
      ? actual.estimatedInput + Math.min(actual.maxOutput, 400)
      : actual.inputTokens + actual.outputTokens;
    const last = [...this.window].reverse().find((w) => w.tokens === estimatedCost);
    if (last) last.tokens = Math.max(real, 1);
    this.dayTokens += real;
  }
}

const usageOf = (u: unknown) => {
  const x = u as {
    inputTokens?: { total?: number } | number;
    outputTokens?: { total?: number } | number;
  } | null;
  const n = (v: { total?: number } | number | undefined) =>
    typeof v === "number" ? v : (v?.total ?? 0);
  return { input: n(x?.inputTokens), output: n(x?.outputTokens) };
};

/**
 * Output tokens reserved per call while it waits for the rolling minute. Groq counts the tokens a call
 * really used against the per-minute cap, not its `max_tokens` allowance (checked 2026-12-10 from the
 * x-ratelimit-remaining-tokens header: a 3,000-token allowance cost the same as a 20-token one). Reserving
 * the whole 2,000-token allowance made a chat step after an extraction wait out most of a minute, inside
 * the turn's request timeout. Answers here run to a few hundred tokens; `settle` corrects to the real count.
 */
export const OUTPUT_RESERVE = 600;

/** Wraps a model so every call goes through the pacer, with `OUTPUT_RESERVE` held for its answer. */
export function pacedModel(model: LanguageModel, pacer: Pacer): LanguageModel {
  if (typeof model === "string") throw new Error("pacedModel needs a model instance");
  return wrapLanguageModel({
    model: model as Parameters<typeof wrapLanguageModel>[0]["model"],
    middleware: {
      specificationVersion: "v4",
      wrapGenerate: async ({ doGenerate, params }) => {
        const est = estimateInputTokens(params);
        const maxOutput = params.maxOutputTokens ?? 2_000;
        const cost = est + Math.min(maxOutput, OUTPUT_RESERVE);
        await pacer.admit(cost);
        const r = await doGenerate();
        const u = usageOf(r.usage);
        pacer.settle(cost, {
          estimatedInput: est,
          maxOutput,
          inputTokens: u.input || est,
          outputTokens: u.output,
        });
        return r;
      },
      wrapStream: async ({ doStream, params }) => {
        const est = estimateInputTokens(params);
        const maxOutput = params.maxOutputTokens ?? 2_000;
        const cost = est + Math.min(maxOutput, OUTPUT_RESERVE);
        await pacer.admit(cost);
        const r = await doStream();
        let settled = false;
        const finish = (usage: unknown) => {
          if (settled) return;
          settled = true;
          const u = usageOf(usage);
          pacer.settle(cost, {
            estimatedInput: est,
            maxOutput,
            inputTokens: u.input || est,
            outputTokens: u.output,
          });
        };
        const stream = r.stream.pipeThrough(
          new TransformStream({
            transform(part, ctl) {
              if ((part as { type?: string }).type === "finish")
                finish((part as { usage?: unknown }).usage);
              ctl.enqueue(part);
            },
            flush() {
              finish(null);
            },
          }),
        );
        return { ...r, stream };
      },
    },
  });
}
