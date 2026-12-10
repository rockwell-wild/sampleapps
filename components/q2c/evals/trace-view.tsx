import Link from "next/link";
import { CheckCircle2, XCircle } from "lucide-react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { Card } from "@/components/ui/card";
import { RunTraceView } from "@/components/q2c/runs/run-trace-view";
import type { EvalTrace } from "@/lib/evals/results";

/**
 * One eval run: its scores and extraction, then the chat turn in the same run viewer visitors use for
 * their own replies, so every failure can be inspected step by step.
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
          <span className="text-muted-foreground">Message:</span> {r.message || "(not sent)"}
        </p>
        <h3 className="mt-3 text-sm font-semibold">Answer</h3>
        <p className="mt-1 whitespace-pre-wrap text-sm" data-testid="trace-answer">
          {r.text || "(no text)"}
        </p>
        {r.error ? <p className="mt-2 text-sm text-danger">Error: {r.error}</p> : null}
      </Card>

      <div className="mt-6" data-testid="trace-run">
        {r.trace ? (
          <RunTraceView trace={r.trace} />
        ) : (
          <p className="text-sm text-muted-foreground">
            No run trace: the turn did not start (see the extraction above).
          </p>
        )}
      </div>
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
