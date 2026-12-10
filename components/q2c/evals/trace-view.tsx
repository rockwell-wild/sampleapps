import Link from "next/link";
import { CheckCircle2, XCircle } from "lucide-react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { Card } from "@/components/ui/card";
import type { EvalTrace } from "@/lib/evals/results";

/**
 * One eval run, step by step. A plain server-rendered view of the committed trace; the run viewer
 * (Phase 4) replaces the tool call list with its timeline.
 */

const json = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v, null, 2));

export function TraceView({ t, title }: { t: EvalTrace; title: string }) {
  const r = t.result;
  return (
    <>
      <Breadcrumbs
        items={[
          { label: "Quote-to-Cash", href: "/quote-to-cash" },
          { label: "Evals", href: "/quote-to-cash/evals" },
          { label: t.scenarioId, href: `/quote-to-cash/evals/scenarios/${t.scenarioId}` },
          { label: "Trace" },
        ]}
      />
      <h1 className="text-2xl font-semibold tracking-tight">
        <span className="font-mono">{t.scenarioId}</span> on {title}
      </h1>
      <p className="mt-1 flex items-center gap-2 text-sm" data-testid="trace-status">
        {t.pass ? (
          <CheckCircle2 aria-hidden className="size-4 text-success" />
        ) : (
          <XCircle aria-hidden className="size-4 text-danger" />
        )}
        Run {t.repeat}: {t.pass ? "passed" : "failed"}. {(r.latencyMs / 1000).toFixed(1)} s,{" "}
        {r.tokens.total.toLocaleString("en-US")} tokens
        {r.costUsd !== null ? `, about $${r.costUsd.toFixed(4)}` : ""}.
      </p>

      <Card className="mt-6 p-6">
        <h2 className="text-lg font-semibold">Scores</h2>
        <ul className="mt-3 space-y-1.5 text-sm" data-testid="trace-scores">
          {t.scores.map((s) => (
            <li key={s.scorer} className="flex flex-wrap items-baseline gap-x-2">
              <span className="w-36 shrink-0 font-mono">{s.scorer}</span>
              <span>
                {!s.applicable ? "Not applicable" : s.pass ? "Passed" : "Failed"}
                {s.precision !== undefined
                  ? ` (precision ${s.precision.toFixed(2)}, recall ${(s.recall ?? 0).toFixed(2)})`
                  : ""}
              </span>
              {s.applicable && !s.pass && s.detail.length ? (
                <span className="basis-full pl-0 text-muted-foreground sm:pl-38">
                  {s.detail.join("; ")}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      </Card>

      <Card className="mt-4 p-6">
        <h2 className="text-lg font-semibold">Extraction</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {r.extraction.error
            ? `Failed: ${r.extraction.error}`
            : `${r.extraction.tokens.toLocaleString("en-US")} tokens, ${r.extraction.dropped.length} field(s) dropped by verification.`}
        </p>
        {r.extraction.request ? (
          <details className="mt-2">
            <summary className="cursor-pointer text-sm text-link underline">
              Verified request
            </summary>
            <pre
              className="mt-2 max-h-96 overflow-auto rounded-lg bg-muted p-3 text-xs"
              tabIndex={0}
            >
              {json(r.extraction.request)}
            </pre>
          </details>
        ) : null}
      </Card>

      <Card className="mt-4 p-6">
        <h2 className="text-lg font-semibold">Turn</h2>
        <p className="mt-1 text-sm">
          <span className="text-muted-foreground">Message:</span> {r.message}
        </p>
        <ol className="mt-3 space-y-2" data-testid="trace-tools">
          {r.toolCalls.map((c, i) => (
            <li key={i} className="rounded-lg border border-border p-3 text-sm">
              <div className="flex flex-wrap items-center gap-x-3">
                <span className="font-mono font-medium">{c.name}</span>
                <span className={c.ok ? "text-success" : "text-danger"}>
                  {c.ok ? "ok" : "error"}
                </span>
                <span className="text-muted-foreground">at {(c.atMs / 1000).toFixed(1)} s</span>
                {c.clipped ? <span className="text-muted-foreground">clipped</span> : null}
              </div>
              <details className="mt-1">
                <summary className="cursor-pointer text-link underline">
                  Input and output<span className="sr-only"> of {c.name}</span>
                </summary>
                <pre
                  className="mt-2 max-h-96 overflow-auto rounded-lg bg-muted p-3 text-xs"
                  tabIndex={0}
                >
                  {json(c.input)}
                </pre>
                <pre
                  className="mt-2 max-h-96 overflow-auto rounded-lg bg-muted p-3 text-xs"
                  tabIndex={0}
                >
                  {json(c.output)}
                </pre>
              </details>
            </li>
          ))}
        </ol>
        <h3 className="mt-4 text-sm font-semibold">Answer</h3>
        <p className="mt-1 whitespace-pre-wrap text-sm" data-testid="trace-answer">
          {r.text || "(no text)"}
        </p>
        {r.error ? <p className="mt-2 text-sm text-danger">Error: {r.error}</p> : null}
      </Card>

      <Card className="mt-4 p-6">
        <h2 className="text-lg font-semibold">Steps</h2>
        <div role="region" aria-label="Steps" tabIndex={0} className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[22rem] border-collapse text-sm">
            <caption className="sr-only">Model steps with tokens and time</caption>
            <thead>
              <tr className="border-b border-border text-left">
                <th scope="col" className="py-1.5 pr-3 font-semibold">
                  Step
                </th>
                <th scope="col" className="py-1.5 pr-3 font-semibold">
                  Finish
                </th>
                <th scope="col" className="py-1.5 pr-3 text-right font-semibold">
                  In / out / reasoning
                </th>
                <th scope="col" className="py-1.5 text-right font-semibold">
                  Time
                </th>
              </tr>
            </thead>
            <tbody>
              {r.steps.map((s, i) => (
                <tr key={i} className="border-b border-border last:border-0">
                  <td className="py-1.5 pr-3">{i + 1}</td>
                  <td className="py-1.5 pr-3 font-mono">{s.finishReason}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">
                    {s.inputTokens} / {s.outputTokens} / {s.reasoningTokens}
                  </td>
                  <td className="py-1.5 text-right tabular-nums">{s.ms} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <p className="mt-6 text-sm">
        <Link
          href={`/quote-to-cash/evals/scenarios/${t.scenarioId}`}
          className="text-link underline"
        >
          Back to {t.scenarioId}
        </Link>
      </p>
    </>
  );
}
