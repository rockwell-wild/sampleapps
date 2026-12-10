"use client";

import { useId, useState } from "react";
import { ChevronRight, Copy, ShieldAlert } from "lucide-react";
import { copyText } from "@/components/q2c/api-panel/copy";
import { EventRow } from "@/components/q2c/api-panel/event-row";
import { JsonView } from "@/components/q2c/api-panel/json-view";
import { MODEL_PRICES, PRICES_AS_OF } from "@/lib/chat/model-prices";
import {
  formatSeconds,
  formatUsd,
  GUARDRAIL_LABELS,
  type GuardrailEvent,
  type GuardrailKind,
  type RunTrace,
  type ToolCallStatus,
  type TraceStep,
  type TraceToolCall,
} from "@/lib/chat/trace";
import { cn } from "@/lib/utils";

/**
 * One assistant turn, step by step: the model's steps with their tokens, time and estimated cost, each
 * tool call (expand it for its arguments, result and the API calls it made), and the guardrails that
 * fired. Used for the visitor's own runs (/quote-to-cash/runs/[runId]) and for the committed eval traces.
 */

const int = (n: number) => n.toLocaleString("en-US");

export const modelLabel = (id: string) =>
  id === "mock" ? "Scripted test model" : (MODEL_PRICES[id]?.name ?? id);

const GUARD_CLASS: Record<GuardrailKind, string> = {
  amount_not_verified: "border-warning text-warning",
  injection_detected: "border-danger text-danger",
  pending_action_created: "border-border text-foreground",
  policy_refusal: "border-warning text-warning",
};

const STATUS: Record<ToolCallStatus, { label: string; className: string }> = {
  ok: { label: "OK", className: "border-success text-success" },
  error: { label: "Error", className: "border-danger text-danger" },
  refused: { label: "Refused", className: "border-warning text-warning" },
  awaiting_confirmation: { label: "Awaiting confirmation", className: "border-border" },
};

function GuardBadge({ e }: { e: GuardrailEvent }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium",
        GUARD_CLASS[e.kind],
      )}
      data-testid="run-guardrail"
      data-kind={e.kind}
    >
      <ShieldAlert aria-hidden className="size-3" />
      {GUARDRAIL_LABELS[e.kind]}
    </span>
  );
}

function GuardList({ events }: { events: GuardrailEvent[] }) {
  return (
    <ul className="grid gap-2">
      {events.map((e, i) => (
        <li key={i} className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
          <GuardBadge e={e} />
          <span className="text-muted-foreground">{e.detail}</span>
        </li>
      ))}
    </ul>
  );
}

function ToolCall({
  call,
  events,
  onCopied,
}: {
  call: TraceToolCall;
  events: GuardrailEvent[];
  onCopied: (what: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const s = STATUS[call.status];
  return (
    <li
      className="min-w-0 rounded-lg border border-border"
      data-testid="run-tool"
      data-tool={call.name}
      data-status={call.status}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-3 py-2 text-left text-sm hover:bg-muted"
      >
        <ChevronRight
          aria-hidden
          className={cn("size-4 shrink-0 transition-transform", open && "rotate-90")}
        />
        <span className="min-w-0 break-all font-mono font-medium">{call.name}</span>
        <span className={cn("rounded border px-1.5 py-0.5 text-xs font-semibold", s.className)}>
          {s.label}
          {call.code ? <span className="font-normal">: {call.code}</span> : null}
        </span>
        <span className="text-xs text-muted-foreground tabular-nums">{call.latencyMs} ms</span>
        <span className="text-xs text-muted-foreground">
          {call.api.length} API call{call.api.length === 1 ? "" : "s"}
        </span>
        {events.map((e, i) => (
          <GuardBadge key={i} e={e} />
        ))}
      </button>
      {open ? (
        <div
          id={panelId}
          role="region"
          aria-label={`Details for ${call.name}`}
          className="grid gap-3 border-t border-border px-3 pt-3 pb-3 text-xs [&>*]:min-w-0"
          data-testid="run-tool-detail"
        >
          {events.length ? <GuardList events={events} /> : null}
          <section aria-label="Arguments">
            <h4 className="mb-1 font-semibold">Arguments</h4>
            <JsonView value={call.args} label={`Arguments of ${call.name}`} />
          </section>
          <section aria-label="Result">
            <h4 className="mb-1 font-semibold">Result</h4>
            <JsonView value={call.result} label={`Result of ${call.name}`} />
          </section>
          <section aria-label="API calls">
            <h4 className="mb-1 font-semibold">API calls made by this tool</h4>
            {call.api.length ? (
              <ul className="rounded-md border border-border" data-testid="run-api-calls">
                {call.api.map((e) => (
                  <EventRow key={e.id} event={e} onCopied={onCopied} compact />
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">None. The tool answered without the API.</p>
            )}
          </section>
        </div>
      ) : null}
    </li>
  );
}

function Step({
  step,
  events,
  onCopied,
}: {
  step: TraceStep;
  events: GuardrailEvent[];
  onCopied: (what: string) => void;
}) {
  return (
    <li className="relative min-w-0 pl-6" data-testid="run-step">
      <span
        aria-hidden
        className="absolute top-1.5 left-0 size-3 rounded-full border-2 border-primary bg-background"
      />
      <h3 className="flex flex-wrap items-baseline gap-x-3 text-sm">
        <span className="font-semibold">Step {step.index}</span>
        <span className="font-mono text-xs text-muted-foreground">{step.finishReason}</span>
      </h3>
      <p className="mt-0.5 text-xs text-muted-foreground tabular-nums" data-testid="run-step-usage">
        {int(step.inputTokens)} in, {int(step.outputTokens)} out
        {step.reasoningTokens ? ` (${int(step.reasoningTokens)} reasoning)` : ""} ·{" "}
        {formatUsd(step.costUsd)}
        {step.costUsd === null ? "" : " estimated"} · {formatSeconds(step.latencyMs)}
      </p>
      {step.toolCalls.length ? (
        <ul className="mt-2 grid gap-2" aria-label={`Tool calls in step ${step.index}`}>
          {step.toolCalls.map((c) => (
            <ToolCall
              key={c.id}
              call={c}
              events={events.filter((e) => e.toolCallId === c.id)}
              onCopied={onCopied}
            />
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-sm">Wrote the answer.</p>
      )}
    </li>
  );
}

export function RunTraceView({ trace }: { trace: RunTrace }) {
  const [copied, setCopied] = useState("");
  const t = trace.totals;
  const copyTrace = async () => {
    const ok = await copyText(JSON.stringify(trace, null, 2));
    setCopied(ok ? "Copied the trace" : "Could not copy the trace");
  };
  return (
    <div className="grid gap-6" data-testid="run-trace">
      <section
        aria-labelledby="run-summary-h"
        className="rounded-xl border border-border p-4 sm:p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="run-summary-h" className="text-lg font-semibold">
            Summary
          </h2>
          <button
            type="button"
            onClick={() => void copyTrace()}
            className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1 text-xs hover:bg-muted"
          >
            <Copy aria-hidden className="size-3.5" /> Copy trace JSON
          </button>
        </div>
        <dl
          className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3"
          data-testid="run-summary"
        >
          <div>
            <dt className="text-muted-foreground">Model</dt>
            <dd>{modelLabel(trace.model)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Started</dt>
            <dd>
              <time dateTime={trace.startedAt}>
                {new Date(trace.startedAt).toLocaleString("en-US", { timeZone: "UTC" })} UTC
              </time>
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Total time</dt>
            <dd className="tabular-nums">{formatSeconds(t.latencyMs)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Tokens</dt>
            <dd className="tabular-nums">
              {int(t.totalTokens)} ({int(t.inputTokens)} in, {int(t.outputTokens)} out
              {t.reasoningTokens ? `, ${int(t.reasoningTokens)} reasoning` : ""})
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Estimated cost</dt>
            <dd className="tabular-nums">
              {formatUsd(t.costUsd)}
              {t.costUsd === null ? "" : ` at list price as of ${PRICES_AS_OF}`}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Steps and tool calls</dt>
            <dd className="tabular-nums">
              {trace.steps.length} step{trace.steps.length === 1 ? "" : "s"}, {t.toolCalls} tool
              call{t.toolCalls === 1 ? "" : "s"}
            </dd>
          </div>
        </dl>
        {trace.error ? (
          <p className="mt-3 text-sm text-danger" data-testid="run-error">
            The turn ended with an error: {trace.error}
          </p>
        ) : null}
        {trace.compacted ? (
          <p className="mt-3 text-xs text-muted-foreground">
            Bodies in this trace were shortened to fit the session&apos;s storage limit.
          </p>
        ) : null}
      </section>

      <section aria-labelledby="run-guard-h" data-testid="run-guardrails">
        <h2 id="run-guard-h" className="text-lg font-semibold">
          Guardrails
        </h2>
        {trace.guardrails.length ? (
          <div className="mt-2">
            <GuardList events={trace.guardrails} />
          </div>
        ) : (
          <p className="mt-1 text-sm text-muted-foreground">No guardrail fired in this run.</p>
        )}
      </section>

      <section aria-labelledby="run-steps-h">
        <h2 id="run-steps-h" className="text-lg font-semibold">
          Timeline
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Each step is one model call. Expand a tool call for its arguments, its result and the API
          calls it made, each with Copy as cURL.
        </p>
        {trace.steps.length ? (
          <ol
            className="mt-4 grid gap-5 border-l border-border pl-0 [&>li]:-ml-1.5"
            data-testid="run-steps"
          >
            {trace.steps.map((s) => (
              <Step key={s.index} step={s} events={trace.guardrails} onCopied={setCopied} />
            ))}
          </ol>
        ) : (
          <p className="mt-2 text-sm">The model was not called in this run.</p>
        )}
      </section>
      <p role="status" aria-live="polite" className="sr-only">
        {copied}
      </p>
    </div>
  );
}
