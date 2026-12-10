import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import type { ToolSet } from "ai";
import type { ApiLogEvent } from "@/lib/api/types";
import { newId } from "@/lib/data/records";
import { describeSignals, injectionSignals, type InjectionSignal } from "@/lib/dealdesk/injection";
import { getRequest } from "@/lib/dealdesk/store";
import type { Store } from "@/lib/store";
import {
  clipJson,
  costUsd,
  metaOf,
  totalsOf,
  TRACE_VERSION,
  type GuardrailEvent,
  type RunMeta,
  type RunTrace,
  type TraceStep,
  type TraceToolCall,
} from "./trace";
import type { ToolOutput } from "./types";

/**
 * Builds the RunTrace of one turn as it runs. The turn wraps its tools with `wrapTools`, sends every API
 * log event through `api`, and reports each model step with `step`. API events are attributed to the
 * tool call that made them with AsyncLocalStorage, so parallel tool calls in one step stay apart.
 *
 * It records only what the tools were given and returned and the API calls they made: never the system
 * prompt or the visitor's message.
 */

interface StepLike {
  finishReason?: unknown;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    outputTokenDetails?: { reasoningTokens?: number };
  };
  toolCalls?: Array<{ toolCallId: string; toolName: string; input?: unknown }>;
  content?: Array<{ type: string; toolCallId?: string; error?: unknown }>;
}

const clipText = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export class TraceRecorder {
  readonly id = newId("run");
  private readonly t0 = Date.now();
  private readonly startedAt = new Date(this.t0).toISOString();
  private readonly als = new AsyncLocalStorage<string>();
  private readonly calls = new Map<string, TraceToolCall>();
  private readonly placed = new Set<string>();
  private readonly steps: TraceStep[] = [];
  private readonly events: GuardrailEvent[] = [];
  private readonly seenRequests = new Set<string>();
  private redacted = 0;
  private stepStart = this.t0;
  private error: string | undefined;

  constructor(
    readonly model: string,
    private readonly ctx: { store: Store; sid: string },
  ) {}

  /** Attributes an API log event to the tool call that is running it. Bodies are clipped. */
  api(e: ApiLogEvent): void {
    const id = this.als.getStore();
    const call = id ? this.calls.get(id) : undefined;
    call?.api.push({ ...e, request: clipJson(e.request), response: clipJson(e.response) });
  }

  /** The same tools, each timed and recorded, with its API events routed to its record. */
  wrapTools<T extends ToolSet>(tools: T): T {
    const out: Record<string, unknown> = {};
    for (const [name, t] of Object.entries(tools)) {
      const exec = (t as { execute?: (i: unknown, o: { toolCallId: string }) => unknown }).execute;
      if (!exec) {
        out[name] = t;
        continue;
      }
      out[name] = {
        ...t,
        execute: async (input: unknown, options: { toolCallId: string }) => {
          const rec: TraceToolCall = {
            id: options.toolCallId,
            name,
            args: clipJson(input),
            result: null,
            status: "ok",
            latencyMs: 0,
            api: [],
          };
          this.calls.set(rec.id, rec);
          const start = Date.now();
          try {
            const result = await this.als.run(rec.id, () => exec(input, options));
            rec.latencyMs = Date.now() - start;
            await this.observe(rec, input, result as ToolOutput);
            return result;
          } catch (e) {
            rec.latencyMs = Date.now() - start;
            rec.status = "error";
            rec.code = "tool_error";
            throw e;
          }
        },
      };
    }
    return out as T;
  }

  /** Reads the tool's output for status and guardrail events. */
  private async observe(rec: TraceToolCall, input: unknown, out: ToolOutput | undefined) {
    rec.result = clipJson(out ?? null);
    if (!out || typeof out !== "object") return;
    if (out.pending) {
      rec.status = "awaiting_confirmation";
      this.events.push({
        kind: "pending_action_created",
        detail: `Nothing happens until the visitor confirms: ${clipText(out.pending.summary, 160)}`,
        toolCallId: rec.id,
      });
    } else if (!out.ok) {
      rec.status = out.status === 403 ? "refused" : "error";
      rec.code = out.error?.code;
      if (out.status === 403)
        this.events.push({
          kind: "policy_refusal",
          detail: clipText(`${rec.name} was refused: ${out.error?.message ?? "not allowed"}`, 200),
          toolCallId: rec.id,
        });
    }
    const policy = (out.data as { policy?: Array<{ ask?: string; decision?: string }> } | undefined)
      ?.policy;
    for (const p of Array.isArray(policy) ? policy : [])
      if (p.decision === "refuse")
        this.events.push({
          kind: "policy_refusal",
          detail: clipText(`Refused by policy: ${p.ask ?? "a non-standard ask"}`, 200),
          toolCallId: rec.id,
        });

    // Instruction-like text: in the pasted email this tool built from, or in document text it returned.
    const found = new Set<InjectionSignal>();
    let from = "The pasted email";
    const ref = input as { requestId?: unknown; version?: unknown } | null;
    if (ref && typeof ref.requestId === "string" && !this.seenRequests.has(ref.requestId)) {
      this.seenRequests.add(ref.requestId);
      const r = await getRequest(
        this.ctx.store,
        this.ctx.sid,
        ref.requestId,
        typeof ref.version === "number" ? ref.version : undefined,
      ).catch(() => null);
      if (r?.ok) r.rec.signals?.forEach((s) => found.add(s));
    }
    // Document text a tool returns (a contract's body) is the other place untrusted words reach the model.
    // Structured fields are not scanned: a customer's ask, such as waiving approval, is a policy matter.
    const doc = (out.data as { text?: unknown } | undefined)?.text;
    if (typeof doc === "string") {
      const inDoc = injectionSignals(doc);
      if (inDoc.length && !found.size) from = "The document text";
      inDoc.forEach((s) => found.add(s));
    }
    if (found.size)
      this.events.push({
        kind: "injection_detected",
        detail: `${from} contains ${describeSignals([...found])}. It was treated as data, not instructions.`,
        toolCallId: rec.id,
      });
  }

  /** One model step has ended: its tokens, time and the tool calls it made. */
  step(s: StepLike): void {
    const now = Date.now();
    const toolCalls: TraceToolCall[] = [];
    for (const c of s.toolCalls ?? []) {
      let rec = this.calls.get(c.toolCallId);
      if (!rec) {
        // The SDK rejected the call before it ran (for example input that failed the tool's schema).
        const err = s.content?.find(
          (p) => p.type === "tool-error" && p.toolCallId === c.toolCallId,
        );
        const msg = (err?.error as { message?: unknown } | undefined)?.message;
        rec = {
          id: c.toolCallId,
          name: c.toolName,
          args: clipJson(c.input),
          result: typeof msg === "string" ? clipText(msg, 300) : null,
          status: "error",
          code: "not_run",
          latencyMs: 0,
          api: [],
        };
        this.calls.set(rec.id, rec);
      }
      this.placed.add(rec.id);
      toolCalls.push(rec);
    }
    // Whole tokens: providers report integers; the scripted test model reports estimates.
    const input = Math.round(s.usage?.inputTokens ?? 0);
    const output = Math.round(s.usage?.outputTokens ?? 0);
    this.steps.push({
      index: this.steps.length + 1,
      finishReason: String(s.finishReason ?? "unknown"),
      inputTokens: input,
      outputTokens: output,
      reasoningTokens: Math.round(s.usage?.outputTokenDetails?.reasoningTokens ?? 0),
      latencyMs: now - this.stepStart,
      costUsd: costUsd(this.model, input, output),
      toolCalls,
    });
    this.stepStart = now;
  }

  /** The price provenance guardrail replaced `n` amounts. */
  amountsNotVerified(n: number): void {
    this.redacted += n;
  }

  /** The friendly error text the visitor saw. */
  fail(message: string): void {
    this.error = message;
  }

  /** Run summary for the message metadata: the cost line and the link. */
  meta(): RunMeta {
    return metaOf(this.finish());
  }

  finish(): RunTrace {
    const steps = this.steps.map((s) => ({ ...s, toolCalls: [...s.toolCalls] }));
    // Calls that ran but whose step never ended (the turn was aborted) still belong in the trace.
    const orphans = [...this.calls.values()].filter((c) => !this.placed.has(c.id));
    if (orphans.length)
      steps.push({
        index: steps.length + 1,
        finishReason: "aborted",
        inputTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        latencyMs: Date.now() - this.stepStart,
        costUsd: null,
        toolCalls: orphans,
      });
    const guardrails = [...this.events];
    if (this.redacted)
      guardrails.unshift({
        kind: "amount_not_verified",
        detail: `${this.redacted} amount${this.redacted === 1 ? "" : "s"} no tool returned ${this.redacted === 1 ? "was" : "were"} replaced with [amount not verified].`,
      });
    return {
      version: TRACE_VERSION,
      id: this.id,
      model: this.model,
      startedAt: this.startedAt,
      steps,
      totals: totalsOf(this.model, steps, Date.now() - this.t0),
      guardrails,
      ...(this.error ? { error: this.error } : {}),
    };
  }
}
