import type { ApiLogEvent } from "@/lib/api/types";
import { MODEL_PRICES } from "./model-prices";

/**
 * What one assistant turn did, step by step: the model's steps, each tool call with the API calls it
 * made, and the guardrails that fired. Shared by the browser (the run viewer) and the server (the chat
 * turn records it, the eval harness commits it). It is session data kept with the chat history, not a
 * log: it holds no system prompt and no visitor message, only what the tools were given and returned.
 */

export const TRACE_VERSION = 1;

export type ToolCallStatus = "ok" | "error" | "refused" | "awaiting_confirmation";

export interface TraceToolCall {
  id: string;
  name: string;
  /** The arguments the model sent, after the tool's own validation. */
  args: unknown;
  /** The tool's output, clipped (see `clipJson`). */
  result: unknown;
  status: ToolCallStatus;
  /** Error code when the call failed or was refused. */
  code?: string;
  latencyMs: number;
  /** The API calls the tool made, in order, exactly as the API panel shows them (bodies clipped). */
  api: ApiLogEvent[];
}

export interface TraceStep {
  index: number;
  finishReason: string;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  latencyMs: number;
  /** List-price estimate from `model-prices.ts`; null for a model without a price. */
  costUsd: number | null;
  toolCalls: TraceToolCall[];
}

export const GUARDRAIL_KINDS = [
  "amount_not_verified",
  "injection_detected",
  "pending_action_created",
  "policy_refusal",
] as const;
export type GuardrailKind = (typeof GUARDRAIL_KINDS)[number];

export interface GuardrailEvent {
  kind: GuardrailKind;
  /** Plain words for the viewer. Never prompt text. */
  detail: string;
  /** The tool call it belongs to, when there is one. */
  toolCallId?: string;
}

export const GUARDRAIL_LABELS: Record<GuardrailKind, string> = {
  amount_not_verified: "Amount not verified",
  injection_detected: "Injection detected",
  pending_action_created: "Waiting for confirmation",
  policy_refusal: "Policy refusal",
};

export interface RunTotals {
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  toolCalls: number;
  costUsd: number | null;
}

export interface RunTrace {
  version: typeof TRACE_VERSION;
  id: string;
  /** Provider model id, or "mock" for the scripted model. */
  model: string;
  startedAt: string;
  steps: TraceStep[];
  totals: RunTotals;
  guardrails: GuardrailEvent[];
  /** The turn ended with an error the visitor saw. Friendly text only. */
  error?: string;
  /** True when bodies were clipped further to fit the per-session cap. */
  compacted?: boolean;
}

/** Sent with each assistant message (message metadata), so the chat can show its cost line and link. */
export interface RunMeta {
  runId: string;
  toolCalls: number;
  tokens: number;
  costUsd: number | null;
  latencyMs: number;
}

export const RUN_ID = /^run_[a-z0-9]{8}$/;

/** List price of a step or a run, from `model-prices.ts`. Reasoning is billed as output and already in it. */
export function costUsd(model: string, inputTokens: number, outputTokens: number): number | null {
  const p = MODEL_PRICES[model];
  return p ? (inputTokens * p.input + outputTokens * p.output) / 1_000_000 : null;
}

export function totalsOf(model: string, steps: TraceStep[], latencyMs: number): RunTotals {
  const sum = (k: "inputTokens" | "outputTokens" | "reasoningTokens") =>
    steps.reduce((a, s) => a + s[k], 0);
  const inputTokens = sum("inputTokens");
  const outputTokens = sum("outputTokens");
  return {
    latencyMs,
    inputTokens,
    outputTokens,
    reasoningTokens: sum("reasoningTokens"),
    totalTokens: inputTokens + outputTokens,
    toolCalls: steps.reduce((a, s) => a + s.toolCalls.length, 0),
    costUsd: costUsd(model, inputTokens, outputTokens),
  };
}

export const metaOf = (t: RunTrace): RunMeta => ({
  runId: t.id,
  toolCalls: t.totals.toolCalls,
  tokens: t.totals.totalTokens,
  costUsd: t.totals.costUsd,
  latencyMs: t.totals.latencyMs,
});

/* --------------------------------- formatting --------------------------------- */

const int = (n: number) => n.toLocaleString("en-US");

export function formatUsd(n: number | null): string {
  if (n === null) return "not priced";
  if (n === 0) return "$0";
  if (n < 0.0001) return "under $0.0001";
  return `$${n.toFixed(4)}`;
}

export const formatSeconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/**
 * The quiet line under an assistant reply, such as "4 tool calls · 3,210 tokens · $0.0011 estimated ·
 * 2.4 s". Null when the turn used no model tokens. The dollar figure is always labeled an estimate.
 */
export function costLine(m: RunMeta): string | null {
  if (m.tokens <= 0) return null;
  const parts = [
    `${m.toolCalls} tool call${m.toolCalls === 1 ? "" : "s"}`,
    `${int(m.tokens)} tokens`,
    ...(m.costUsd === null ? [] : [`${formatUsd(m.costUsd)} estimated`]),
    formatSeconds(m.latencyMs),
  ];
  return parts.join(" · ");
}

/* ---------------------------------- clipping ---------------------------------- */

/** Bodies in a trace are clipped to this many characters of JSON. */
export const TRACE_BODY_CHARS = 4_000;

/** A value that fits, or a marker with a preview of its JSON. */
export function clipJson(value: unknown, max = TRACE_BODY_CHARS): unknown {
  if (value === undefined) return null;
  let text: string;
  try {
    text = JSON.stringify(value) ?? "null";
  } catch {
    return "[unserializable]";
  }
  if (text.length <= max) return value;
  return { _clipped: true, chars: text.length, preview: `${text.slice(0, max)}…` };
}
