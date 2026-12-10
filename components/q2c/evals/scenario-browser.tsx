"use client";

import Link from "next/link";
import { useMemo } from "react";
import { CheckCircle2, XCircle } from "lucide-react";
import { DataList, type Column } from "@/components/q2c/data-list";

/** The scenario browser: sortable, filterable, every public scenario with its result per model. */

export interface BrowserRow {
  id: string;
  category: string;
  categoryLabel: string;
  description: string;
  cells: Array<{
    model: string;
    name: string;
    passed: number;
    runs: number;
    failing: string[];
    trace: string | null;
  }>;
}

export function ScenarioBrowser({
  rows,
  models,
}: {
  rows: BrowserRow[];
  models: Array<{ id: string; name: string }>;
}) {
  const columns = useMemo<Column<BrowserRow>[]>(
    () => [
      {
        id: "id",
        header: "Scenario",
        sort: (r) => r.id,
        text: (r) => r.id,
        cell: (r) => (
          <Link
            href={`/quote-to-cash/evals/scenarios/${r.id}`}
            className="font-mono text-link underline"
          >
            {r.id}
          </Link>
        ),
      },
      {
        id: "category",
        header: "Category",
        sort: (r) => r.categoryLabel,
        text: (r) => r.categoryLabel,
        cell: (r) => r.categoryLabel,
      },
      {
        id: "description",
        header: "Description",
        text: (r) => r.description,
        cell: (r) => <span className="text-muted-foreground">{r.description}</span>,
      },
      ...models.map<Column<BrowserRow>>((m, i) => ({
        id: `model-${i}`,
        header: m.name,
        sort: (r) => {
          const c = r.cells[i];
          return c && c.runs ? c.passed / c.runs : -1;
        },
        text: (r) => {
          const c = r.cells[i];
          return c
            ? `${c.passed}/${c.runs}${c.failing.length ? ` ${c.failing.join(" ")}` : ""}`
            : "";
        },
        cell: (r) => {
          const c = r.cells[i];
          if (!c || !c.runs) return <span className="text-muted-foreground">Not run</span>;
          const ok = c.passed === c.runs;
          return (
            <span className="flex flex-col gap-0.5">
              <span className="flex items-center gap-1.5">
                {ok ? (
                  <CheckCircle2 aria-hidden className="size-4 text-success" />
                ) : (
                  <XCircle aria-hidden className="size-4 text-danger" />
                )}
                {ok ? "Passed" : "Failed"} {c.passed}/{c.runs}
              </span>
              {c.failing.length ? (
                <span className="font-mono text-xs text-muted-foreground">
                  {c.failing.join(", ")}
                </span>
              ) : null}
              {c.trace ? (
                <Link href={c.trace} className="text-xs text-link underline">
                  Trace
                  <span className="sr-only">
                    {" "}
                    of {r.id} on {c.name}
                  </span>
                </Link>
              ) : null}
            </span>
          );
        },
      })),
    ],
    [models],
  );
  const categories = useMemo(
    () =>
      [...new Map(rows.map((r) => [r.category, r.categoryLabel])).entries()].map(
        ([value, label]) => ({ value, label }),
      ),
    [rows],
  );
  return (
    <DataList
      storageKey="evals-scenarios"
      rows={rows}
      columns={columns}
      rowKey={(r) => r.id}
      caption="Eval scenarios"
      exportName="eval-scenarios"
      testId="evals-scenarios"
      defaultSort={{ id: "id", dir: "asc" }}
      filter={{ label: "Category", options: categories, get: (r) => r.category }}
    />
  );
}
