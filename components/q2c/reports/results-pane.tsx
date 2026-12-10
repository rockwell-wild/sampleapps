"use client";

import { LoadExamples } from "@/components/q2c/load-examples";
import { Button } from "@/components/ui/button";
import { formatDateLike } from "@/lib/reports/format";
import type { FieldMeta, ReportDef, ReportResult } from "@/lib/reports/types";
import { BarsChart, ChartFrame, FunnelBars, PlotChart } from "./report-chart";
import { RowsTable, SummaryTable } from "./result-table";

/** The report preview: problems, the drill chip, the count, the chart and the table. */
export function ResultsPane({
  def,
  fields,
  problem,
  runError,
  drilling,
  drillKey,
  onClearDrill,
  onDrill,
  shown,
  mineOnly,
  onMineOnly,
  groupLabel,
}: {
  def: ReportDef;
  fields: FieldMeta[];
  /** Why the draft cannot run, if it cannot. */
  problem: string | null;
  runError: string | null;
  /** The results are narrowed to one group. */
  drilling: boolean;
  drillKey: string | null;
  onClearDrill: () => void;
  onDrill: (key: string) => void;
  /** The latest result for this draft, or null while it runs. */
  shown: { r: ReportResult; at: string } | null;
  mineOnly: boolean;
  onMineOnly: (v: boolean) => void;
  groupLabel: string;
}) {
  const fieldLabel = (fid: string) => fields.find((f) => f.id === fid)?.label ?? fid;
  const grouped = def.format !== "tabular";
  const chartType = def.chart.type;
  const r = shown?.r;
  return (
    <div
      className="min-w-0 rounded-2xl border border-border bg-card p-4"
      data-testid="report-preview"
    >
      {problem ? (
        <p role="alert" className="text-sm text-danger" data-testid="report-problem">
          {problem}
        </p>
      ) : runError ? (
        <p role="alert" className="text-sm text-danger">
          {runError}
        </p>
      ) : null}
      {drilling ? (
        <p className="mb-3 flex flex-wrap items-center gap-2 text-sm" data-testid="drill-chip">
          <span className="rounded-full bg-muted px-3 py-1">
            Showing {fieldLabel(def.groups[0]!.field)}:{" "}
            {fields.find((f) => f.id === def.groups[0]!.field)?.kind === "date"
              ? formatDateLike(drillKey ?? "")
              : drillKey}
          </span>
          <Button size="sm" variant="ghost" onClick={onClearDrill}>
            Show all groups
          </Button>
        </p>
      ) : null}
      {!r && !problem && !runError ? (
        <p role="status" className="text-muted-foreground">
          Running…
        </p>
      ) : null}
      {fields.some((f) => f.id === "owner") ? (
        <label className="mb-2 flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4"
            checked={mineOnly}
            onChange={(e) => onMineOnly(e.target.checked)}
            data-testid="mine-only"
          />
          Only my records
        </label>
      ) : null}
      {r ? (
        <>
          <p className="mb-3 text-sm text-muted-foreground" data-testid="report-count">
            <strong className="text-foreground">{r.matched.toLocaleString("en-US")}</strong> record
            {r.matched === 1 ? "" : "s"}
            {r.truncated ? `, showing the first ${def.limit}` : ""}
            {shown
              ? `, as of ${new Date(shown.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`
              : ""}
          </p>
          {r.matched === 0 && def.filters.length === 0 && !mineOnly ? (
            <div className="mb-3">
              <LoadExamples lead="This report type has no records yet." />
            </div>
          ) : null}
          {grouped && chartType !== "none" && r.chart.categories.length ? (
            <div className="mb-4" data-testid="report-chart">
              {chartType === "bar" ? (
                <BarsChart c={r.chart} />
              ) : chartType === "funnel" ? (
                <FunnelBars c={r.chart} />
              ) : (
                <ChartFrame title={def.name} c={r.chart}>
                  <PlotChart type={chartType} c={r.chart} height={260} />
                </ChartFrame>
              )}
            </div>
          ) : null}
          {r.format === "tabular" || (!r.groups.length && !r.matrix) ? (
            <RowsTable cols={r.columns} rows={r.rows} caption={def.name} />
          ) : (
            <SummaryTable
              result={r}
              caption={def.name}
              onDrill={onDrill}
              select={{ title: def.name, testId: "report-bulk", groupLabel }}
            />
          )}
        </>
      ) : null}
    </div>
  );
}
