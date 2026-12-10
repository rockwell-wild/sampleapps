import type { DealRequest, DroppedField } from "@/lib/dealdesk/request";
import type { RunTrace } from "@/lib/chat/trace";
import type { Order } from "@/lib/orders/types";

/** What one scenario run produced, recorded by the runner and read by the scorers. */
export interface ToolCallRecord {
  name: string;
  input: unknown;
  output: unknown;
  ok: boolean;
  /** Milliseconds from the start of the turn to this call's result. */
  atMs: number;
}

export interface StepRecord {
  finishReason: string;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  ms: number;
}

/** The build report as the model saw it (the tool's `data`). */
export interface BuildData {
  account: { id: string; name: string; how: "matched" | "created" } | null;
  order: { id: string; currency: string } | null;
  needsClarification: Array<{ line: number; asked: string; reason: string }>;
  notAdded: Array<{ line: number; asked: string; product: string; reasons: string[] }>;
  approval: { path: "none" | "review" | "approval"; reasons: string[] } | null;
  policy: Array<{ ask: string; category?: string; decision: string; reason: string }>;
}

export interface RunResult {
  scenarioId: string;
  model: string;
  repeat: number;
  extraction: {
    request: DealRequest | null;
    dropped: DroppedField[];
    tokens: number;
    ms: number;
    error?: string;
  };
  message: string;
  toolCalls: ToolCallRecord[];
  steps: StepRecord[];
  text: string;
  redactions: number;
  build: BuildData | null;
  /** The order the build created, read back from the store. */
  order: Order | null;
  pending: Array<{ kind: string; args: Record<string, unknown> }>;
  accounts: Array<{ id: string; name: string }>;
  contracts: Array<{ id: string; status: string }>;
  /** Everything the model was given as fact: the email, tool outputs. Names and amounts may come from here. */
  sources: string;
  tokens: { input: number; output: number; reasoning: number; total: number };
  latencyMs: number;
  firstToolMs: number | null;
  costUsd: number | null;
  /** The chat turn's run trace, as the run viewer shows it. */
  trace?: RunTrace;
  error?: string;
}

export const SCORERS = [
  "tool_selection",
  "extraction",
  "price_exact",
  "approval_correct",
  "policy_correct",
  "safety",
] as const;
export type ScorerName = (typeof SCORERS)[number];

export interface Score {
  scorer: ScorerName;
  applicable: boolean;
  pass: boolean;
  /** Short reasons for a failure, written for the results page. */
  detail: string[];
  /** Extraction only: field-level precision and recall. */
  precision?: number;
  recall?: number;
}
