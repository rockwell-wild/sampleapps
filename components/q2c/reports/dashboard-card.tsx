"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { SelectBox } from "@/components/ui/select-box";
import { SelectionBar } from "@/components/q2c/selection-bar";
import type { ComponentRun } from "@/lib/api/endpoints/dashboards";
import { chartFor } from "@/lib/reports/chart";
import { formatValue } from "@/lib/reports/format";
import type { DashComponent, ReportResult } from "@/lib/reports/types";
import { cn } from "@/lib/utils";
import { BarsChart, ChartFrame, FunnelBars, Gauge, PlotChart } from "./report-chart";
import { RowsTable, SummaryTable, groupActions } from "./result-table";

const GRID: Record<DashComponent["width"], string> = {
  1: "col-span-1",
  2: "col-span-2",
  3: "col-span-2 lg:col-span-3",
  4: "col-span-2 lg:col-span-4",
};

/** The group a chart label stands for, so a click can open the records behind it. */
const keyFor = (r: ReportResult, label: string) =>
  r.groups.find((g) => g.label === label)?.key ??
  r.matrix?.rowKeys[r.matrix.rowLabels.indexOf(label)] ??
  label;

/** Full scale of a gauge in the units the numbers are stored in. */
function gaugeMax(kind: string, goal: number | null) {
  const g = goal ?? 100;
  return kind === "money" ? g * 100 : kind === "percent" ? g * 100 : g;
}

function Body({ comp, run }: { comp: DashComponent; run: ComponentRun }) {
  const router = useRouter();
  const result = run.result!;
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const mi = Math.min(comp.measure, result.measures.length - 1);
  const meas = result.measures[mi]!;
  const reportId = run.report!.id;
  const drill = (label: string) =>
    router.push(
      `/quote-to-cash/reports/${reportId}?g=${encodeURIComponent(keyFor(result, label))}`,
    );

  if (comp.type === "metric")
    return (
      <p
        className="text-xl font-semibold tabular-nums sm:text-2xl"
        data-testid="kpi-value"
        title={formatValue(meas.kind, result.total.values[mi])}
      >
        {formatValue(meas.kind, result.total.values[mi], true) || "n/a"}
      </p>
    );
  if (comp.type === "gauge") {
    const v = result.total.values[mi] ?? null;
    return (
      <Gauge
        value={v}
        max={gaugeMax(meas.kind, comp.goal)}
        text={formatValue(meas.kind, v, true) || "n/a"}
        label={comp.title}
      />
    );
  }
  if (result.matched === 0) return <p className="text-sm text-muted-foreground">No data yet.</p>;

  const c = chartFor(result, mi);
  if (comp.type === "table") {
    if (result.format === "tabular")
      return (
        <>
          <RowsTable cols={result.columns} rows={result.rows.slice(0, 8)} caption={comp.title} />
          {result.matched > 8 ? (
            <p className="mt-1 text-xs text-muted-foreground">
              Showing 8 of {result.matched}.{" "}
              <Link className="text-link underline" href={`/quote-to-cash/reports/${reportId}`}>
                Open the report
              </Link>
            </p>
          ) : null}
        </>
      );
    return (
      <SummaryTable
        result={result}
        caption={comp.title}
        maxMeasures={2}
        onDrill={drill}
        select={
          result.matrix
            ? undefined
            : { title: comp.title, testId: `widget-bulk-${comp.id}`, groupLabel: "Group" }
        }
      />
    );
  }
  if (comp.type === "column" || comp.type === "line" || comp.type === "donut")
    return (
      <ChartFrame title={comp.title} c={c}>
        <PlotChart type={comp.type} c={c} onSelect={drill} />
      </ChartFrame>
    );

  // Bars and funnels: every row can be ticked and exported or turned into a task.
  const selectable = !result.matrix;
  const chosen = result.groups.filter((g) => picked.has(g.label));
  const pick = selectable
    ? {
        any: picked.size > 0,
        has: (l: string) => picked.has(l),
        toggle: (l: string) =>
          setPicked((p) => {
            const n = new Set(p);
            if (n.has(l)) n.delete(l);
            else n.add(l);
            return n;
          }),
        name: (l: string) => `Select ${l} in ${comp.title}`,
        Box: ({ label }: { label: string }) => (
          <SelectBox
            always={picked.size > 0}
            checked={picked.has(label)}
            onChange={() =>
              setPicked((p) => {
                const n = new Set(p);
                if (n.has(label)) n.delete(label);
                else n.add(label);
                return n;
              })
            }
            aria-label={`Select ${label} in ${comp.title}`}
          />
        ),
      }
    : undefined;
  return (
    <>
      {comp.type === "funnel" ? (
        <FunnelBars c={c} onSelect={drill} pick={pick} />
      ) : (
        <BarsChart c={c} onSelect={drill} pick={pick} />
      )}

      {selectable ? (
        <SelectionBar
          testId={`widget-bulk-${comp.id}`}
          count={chosen.length}
          onClear={() => setPicked(new Set())}
          actions={groupActions(comp.title, "Group", chosen, result.measures, () =>
            setPicked(new Set()),
          )}
        />
      ) : null}
    </>
  );
}

export function DashCard({
  comp,
  run,
  chrome,
}: {
  comp: DashComponent;
  run: ComponentRun | undefined;
  /** Edit controls, shown in the header while the dashboard is being edited. */
  chrome?: React.ReactNode;
}) {
  const small = comp.type === "metric" || comp.type === "gauge";
  return (
    <section
      aria-labelledby={`wt-${comp.id}`}
      data-testid="dashboard-widget"
      className={cn(
        "min-w-0 rounded-2xl border border-border bg-card p-4",
        small ? "col-span-1" : GRID[comp.width],
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <h2 id={`wt-${comp.id}`} className="text-sm font-medium text-muted-foreground">
          {comp.title}
        </h2>
        {chrome}
      </div>
      <div className="mt-2">
        {!run ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : run.error || !run.result ? (
          <p role="alert" className="text-sm text-danger">
            {run.error ?? "Could not run this report."}
          </p>
        ) : (
          <Body comp={comp} run={run} />
        )}
      </div>
      {run?.report ? (
        <p className="mt-2 text-xs text-muted-foreground">
          <Link
            className="hover:underline"
            href={`/quote-to-cash/reports/${run.report.id}`}
            aria-label={`Open report ${run.report.name}`}
          >
            {run.report.name}
          </Link>
          {run.result ? `, ${run.result.matched.toLocaleString("en-US")} records` : ""}
        </p>
      ) : null}
    </section>
  );
}
