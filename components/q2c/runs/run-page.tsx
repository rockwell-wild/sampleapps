"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { ApiClientError, apiFetch } from "@/lib/api/client";
import { RUN_ID, type RunTrace } from "@/lib/chat/trace";
import { RunTraceView } from "./run-trace-view";

/** A run from the visitor's own session, read through the API like every other record page. */
export function RunPage({ runId }: { runId: string }) {
  const [state, setState] = useState<
    { kind: "loading" } | { kind: "ok"; trace: RunTrace } | { kind: "missing" } | { kind: "error" }
  >(RUN_ID.test(runId) ? { kind: "loading" } : { kind: "missing" });

  useEffect(() => {
    if (!RUN_ID.test(runId)) return;
    let cancelled = false;
    apiFetch<RunTrace>(`/api/v1/chat/runs/${runId}`)
      .then((trace) => !cancelled && setState({ kind: "ok", trace }))
      .catch(
        (e: unknown) =>
          !cancelled &&
          setState({
            kind: e instanceof ApiClientError && e.status === 404 ? "missing" : "error",
          }),
      );
    return () => {
      cancelled = true;
    };
  }, [runId]);

  return (
    <>
      <Breadcrumbs
        items={[
          { label: "Quote-to-Cash", href: "/quote-to-cash" },
          { label: "Assistant runs" },
          { label: runId },
        ]}
      />
      <h1 className="text-2xl font-semibold tracking-tight">
        Run <span className="font-mono">{runId}</span>
      </h1>
      <p className="mt-1 max-w-prose text-sm text-muted-foreground">
        What the assistant did for one reply: every model step, tool call and API call, with tokens,
        time and an estimated cost. Code computed every price; the model only chose the tools. Runs
        are kept with this session&apos;s conversation and cleared with it.
      </p>
      <div className="mt-6" aria-busy={state.kind === "loading"}>
        {state.kind === "loading" ? (
          <p className="text-sm text-muted-foreground" role="status">
            Loading the run…
          </p>
        ) : state.kind === "ok" ? (
          <RunTraceView trace={state.trace} />
        ) : (
          <div
            role="alert"
            className="rounded-lg border border-border p-4 text-sm"
            data-testid="run-missing"
          >
            {state.kind === "missing"
              ? "This run is not in your session. Runs stay with the conversation that made them, and clearing the conversation removes them."
              : "The run could not be loaded. Try again."}{" "}
            <Link href="/quote-to-cash" className="text-link underline">
              Back to Quote-to-Cash
            </Link>
          </div>
        )}
      </div>
    </>
  );
}
