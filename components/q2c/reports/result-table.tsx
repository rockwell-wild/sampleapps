"use client";

import { Fragment, useState } from "react";
import { SelectBox } from "@/components/ui/select-box";
import { SelectionBar, type SelectionAction } from "@/components/q2c/selection-bar";
import { apiFetch } from "@/lib/api/client";
import { downloadCsv } from "@/lib/download";
import { formatValue } from "@/lib/reports/format";
import type { ColumnMeta, GroupNode, ReportResult, Row } from "@/lib/reports/types";
import { cn } from "@/lib/utils";

const num = (k: ColumnMeta["kind"]) => k === "number" || k === "money" || k === "percent";

function Cells({ row, cols }: { row: Row; cols: ColumnMeta[] }) {
  return (
    <>
      {cols.map((c) => (
        <td key={c.id} className={cn("px-3 py-1.5", num(c.kind) && "text-right tabular-nums")}>
          {formatValue(c.kind, row[c.id])}
        </td>
      ))}
    </>
  );
}

export function RowsTable({
  cols,
  rows,
  caption,
}: {
  cols: ColumnMeta[];
  rows: Row[];
  caption: string;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="text-left text-xs text-muted-foreground">
          <tr>
            {cols.map((c) => (
              <th
                key={c.id}
                scope="col"
                className={cn("px-3 py-1.5 font-medium", num(c.kind) && "text-right")}
              >
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-border">
              <Cells row={r} cols={cols} />
            </tr>
          ))}
          {rows.length === 0 ? (
            <tr>
              <td colSpan={cols.length} className="px-3 py-4 text-muted-foreground">
                No records match.
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}

interface SelectProps {
  /** Names the checkboxes, "Select X in {title}". */
  title: string;
  testId: string;
  groupLabel: string;
}

/** Export and follow-up tasks for ticked groups, shared by every component that lets you tick rows. */
export function groupActions(
  title: string,
  groupLabel: string,
  chosen: GroupNode[],
  measures: ReportResult["measures"],
  done: () => void,
): SelectionAction[] {
  return [
    {
      id: "export",
      label: "Export CSV",
      run: () => {
        downloadCsv(
          title,
          [groupLabel, ...measures.map((x) => x.label)],
          chosen.map((g) => [g.label, ...measures.map((x, i) => formatValue(x.kind, g.values[i]))]),
        );
        return `${chosen.length} row${chosen.length === 1 ? "" : "s"} exported.`;
      },
    },
    {
      id: "tasks",
      label: "Create follow-up tasks",
      run: async () => {
        let ok = 0;
        for (const g of chosen) {
          try {
            await apiFetch("/api/v1/tasks", {
              method: "POST",
              body: {
                title: `Follow up: ${g.label} (${title})`,
                note: `${measures[0]!.label}: ${formatValue(measures[0]!.kind, g.values[0])}`,
              },
            });
            ok++;
          } catch {
            /* counted below */
          }
        }
        done();
        return `${ok} task${ok === 1 ? "" : "s"} created${ok < chosen.length ? `, ${chosen.length - ok} could not be created` : ""}. See Tasks.`;
      },
    },
  ];
}

/**
 * A summary or matrix as a table: every group with its subtotals, the grand total underneath. With
 * `select`, groups can be ticked and turned into a CSV or follow-up tasks. With `onDrill`, a group's
 * name opens the records behind it.
 */
export function SummaryTable({
  result,
  caption,
  onDrill,
  select,
  maxMeasures,
}: {
  result: ReportResult;
  caption: string;
  onDrill?: (key: string) => void;
  select?: SelectProps;
  /** Show only the first n measures (a dashboard table is narrow). */
  maxMeasures?: number;
}) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const measures = result.measures.slice(0, maxMeasures ?? result.measures.length);
  const top = result.groups;
  const chosen = top.filter((g) => picked.has(g.key));
  const toggle = (k: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  const render = (g: GroupNode, depth: number): React.ReactNode => (
    <Fragment key={`${depth}-${g.key}`}>
      <tr className={cn("group/row border-t border-border", depth === 0 && "bg-muted/40")}>
        {select ? (
          <td className="w-6 py-1.5 pl-3">
            {depth === 0 ? (
              <SelectBox
                always={picked.size > 0}
                checked={picked.has(g.key)}
                onChange={() => toggle(g.key)}
                aria-label={`Select ${g.label} in ${select.title}`}
              />
            ) : null}
          </td>
        ) : null}
        <th
          scope="row"
          className="px-3 py-1.5 text-left font-medium"
          style={{ paddingLeft: `${0.75 + depth * 1.25}rem` }}
        >
          {onDrill && depth === 0 ? (
            <button
              type="button"
              className="text-left text-link hover:underline"
              onClick={() => onDrill(g.key)}
              title={`Open the records behind ${g.label}`}
            >
              {g.label}
            </button>
          ) : (
            g.label
          )}
          <span className="ml-2 text-xs font-normal text-muted-foreground">({g.count})</span>
        </th>
        {measures.map((m, i) => (
          <td key={i} className="px-3 py-1.5 text-right tabular-nums">
            {formatValue(m.kind, g.values[i]) || "n/a"}
          </td>
        ))}
      </tr>
      {g.children?.map((c) => render(c, depth + 1))}
      {g.rows ? (
        <tr>
          <td colSpan={measures.length + 1 + (select ? 1 : 0)} className="bg-card px-3 pb-2">
            <RowsTable cols={result.columns} rows={g.rows} caption={`Records in ${g.label}`} />
          </td>
        </tr>
      ) : null}
    </Fragment>
  );

  const m = result.matrix;
  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">{caption}</caption>
          <thead className="text-left text-xs text-muted-foreground">
            {m ? (
              <tr>
                <th scope="col" className="px-3 py-1.5 font-medium">
                  <span className="sr-only">Group</span>
                </th>
                {m.colLabels.map((c) => (
                  <th key={c} scope="col" className="px-3 py-1.5 text-right font-medium">
                    {c}
                  </th>
                ))}
                <th scope="col" className="px-3 py-1.5 text-right font-medium">
                  Total
                </th>
              </tr>
            ) : (
              <tr>
                {select ? (
                  <th scope="col" className="w-6 py-1.5 pl-3">
                    <span className="sr-only">Select</span>
                  </th>
                ) : null}
                <th scope="col" className="px-3 py-1.5 font-medium">
                  {select?.groupLabel ?? "Group"}
                </th>
                {measures.map((x, i) => (
                  <th key={i} scope="col" className="px-3 py-1.5 text-right font-medium">
                    {x.label}
                  </th>
                ))}
              </tr>
            )}
          </thead>
          <tbody>
            {m ? (
              <>
                {m.rowLabels.map((rl, ri) => (
                  <tr key={m.rowKeys[ri]} className="border-t border-border">
                    <th scope="row" className="px-3 py-1.5 text-left font-medium">
                      {onDrill ? (
                        <button
                          type="button"
                          className="text-link hover:underline"
                          onClick={() => onDrill(m.rowKeys[ri]!)}
                        >
                          {rl}
                        </button>
                      ) : (
                        rl
                      )}
                    </th>
                    {m.cells[ri]!.map((v, ci) => (
                      <td key={ci} className="px-3 py-1.5 text-right tabular-nums">
                        {formatValue(result.measures[0]!.kind, v, true) || "-"}
                      </td>
                    ))}
                    <td className="px-3 py-1.5 text-right font-medium tabular-nums">
                      {formatValue(result.measures[0]!.kind, m.rowTotals[ri], true) || "-"}
                    </td>
                  </tr>
                ))}
                <tr className="border-t-2 border-border font-semibold">
                  <th scope="row" className="px-3 py-1.5 text-left">
                    Total
                  </th>
                  {m.colTotals.map((v, ci) => (
                    <td key={ci} className="px-3 py-1.5 text-right tabular-nums">
                      {formatValue(result.measures[0]!.kind, v, true) || "-"}
                    </td>
                  ))}
                  <td className="px-3 py-1.5 text-right tabular-nums">
                    {formatValue(result.measures[0]!.kind, m.grand, true) || "-"}
                  </td>
                </tr>
              </>
            ) : (
              <>
                {top.map((g) => render(g, 0))}
                <tr className="border-t-2 border-border font-semibold">
                  {select ? <td /> : null}
                  <th scope="row" className="px-3 py-1.5 text-left">
                    Total ({result.total.count})
                  </th>
                  {measures.map((x, i) => (
                    <td key={i} className="px-3 py-1.5 text-right tabular-nums">
                      {formatValue(x.kind, result.total.values[i]) || "n/a"}
                    </td>
                  ))}
                </tr>
              </>
            )}
          </tbody>
        </table>
      </div>
      {select ? (
        <SelectionBar
          testId={select.testId}
          count={chosen.length}
          onClear={() => setPicked(new Set())}
          actions={groupActions(select.title, select.groupLabel, chosen, measures, () =>
            setPicked(new Set()),
          )}
        />
      ) : null}
    </>
  );
}
