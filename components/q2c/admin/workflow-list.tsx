"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { formatWhen } from "@/components/q2c/contract/bubbles";
import { Button, buttonVariants } from "@/components/ui/button";
import { apiFetch } from "@/lib/api/client";
import { describeFlow, isRecordEvent, recordFields, type Flow } from "@/lib/obligations/flows";
import type { RunEntry } from "@/lib/obligations/engine";
import type { ObjectDef } from "@/lib/objects/types";

/** Every workflow in the org: the ones a visitor builds here and the starter ones that route obligations. */
export function WorkflowList() {
  const [flows, setFlows] = useState<Flow[] | null>(null);
  const [log, setLog] = useState<RunEntry[]>([]);
  const [objects, setObjects] = useState<ObjectDef[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      Promise.all([
        apiFetch<{ data: Flow[]; log: RunEntry[] }>("/api/v1/flows"),
        apiFetch<{ data: ObjectDef[] }>("/api/v1/objects"),
      ])
        .then(([f, o]) => {
          setFlows(f.data);
          setLog(f.log);
          setObjects(o.data);
        })
        .catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not load")),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  async function toggle(f: Flow) {
    try {
      await apiFetch(`/api/v1/flows/${f.id}`, { method: "PATCH", body: { enabled: !f.enabled } });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not change the workflow");
    }
  }

  return (
    <>
      <Breadcrumbs
        items={[
          { label: "Quote-to-Cash" },
          { label: "Admin", href: "/quote-to-cash/admin" },
          { label: "Workflows" },
        ]}
      />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Workflows</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Automations that run by themselves: when something happens and the conditions hold, do
            these things. Build one by dragging blocks onto the canvas.
          </p>
        </div>
        <Link
          href="/quote-to-cash/admin/workflows/new"
          className={buttonVariants()}
          data-testid="new-workflow"
        >
          <Plus aria-hidden className="size-4" /> New workflow
        </Link>
      </div>
      {error ? (
        <p role="alert" className="mt-4 text-sm text-danger">
          {error}
        </p>
      ) : null}

      {flows === null ? (
        <p role="status" className="mt-6 text-muted-foreground">
          Loading…
        </p>
      ) : flows.length === 0 ? (
        <p className="mt-6 text-muted-foreground" data-testid="no-workflows">
          No workflows yet.
        </p>
      ) : (
        <ul className="mt-6 grid gap-3" data-testid="workflow-list">
          {flows.map((f) => {
            const o = f.objectId ? objects.find((x) => x.id === f.objectId) : undefined;
            return (
              <li key={f.id} className="rounded-xl border border-border bg-card p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="font-semibold">
                      <Link
                        href={`/quote-to-cash/admin/workflows/${f.id}`}
                        className="text-link underline"
                      >
                        {f.name}
                      </Link>
                    </h2>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {describeFlow(
                        f,
                        isRecordEvent(f.event) && o
                          ? { label: o.label, fields: recordFields(o) }
                          : undefined,
                      )}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    aria-pressed={f.enabled}
                    onClick={() => void toggle(f)}
                  >
                    {f.enabled ? "Active" : "Paused"}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <section aria-labelledby="log-h" className="mt-10">
        <h2 id="log-h" className="text-lg font-semibold">
          Recent runs
        </h2>
        {log.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">Nothing has run yet.</p>
        ) : (
          <ul className="mt-3 grid gap-2 text-sm" data-testid="run-log">
            {log.slice(0, 10).map((r) => (
              <li key={r.id}>
                <span className="font-medium">{r.flowName}</span>{" "}
                <span className="text-muted-foreground">
                  · {r.subject} · {formatWhen(r.at)} · {r.results.join("; ")}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
