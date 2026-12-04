import type { Cell, Sheet } from "@/lib/xlsx";
import { formatValue } from "./format";
import type { FieldKind, GroupNode, ReportResult } from "./types";

/** A value as a spreadsheet cell: money in dollars and percent as a fraction, so Excel formats them. */
export function toCell(kind: FieldKind, v: unknown): Cell {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") {
    if (kind === "money") return { n: v / 100, fmt: "money" };
    if (kind === "percent") return { n: v / 10_000, fmt: "pct" };
    return Number.isInteger(v) ? { n: v, fmt: "int" } : v;
  }
  return kind === "date" ? String(v) : String(v);
}

/** The result as a grid with a header row: detail rows, groups with subtotals, or the matrix. */
export function resultGrid(result: ReportResult, groupLabel = "Group"): Cell[][] {
  if (result.format === "tabular" || (!result.groups.length && !result.matrix))
    return [
      result.columns.map((c) => c.label),
      ...result.rows.map((r) => result.columns.map((c) => toCell(c.kind, r[c.id]))),
    ];
  const m = result.matrix;
  if (m)
    return [
      [groupLabel, ...m.colLabels, "Total"],
      ...m.rowLabels.map((l, i): Cell[] => [
        l,
        ...m.cells[i]!.map((v) => toCell(result.measures[0]!.kind, v)),
        toCell(result.measures[0]!.kind, m.rowTotals[i]),
      ]),
      [
        "Total",
        ...m.colTotals.map((v) => toCell(result.measures[0]!.kind, v)),
        toCell(result.measures[0]!.kind, m.grand),
      ],
    ];
  const out: Cell[][] = [[groupLabel, "Records", ...result.measures.map((x) => x.label)]];
  const walk = (g: GroupNode, depth: number) => {
    out.push([
      `${"  ".repeat(depth)}${g.label}`,
      { n: g.count, fmt: "int" },
      ...result.measures.map((x, i) => toCell(x.kind, g.values[i])),
    ]);
    g.children?.forEach((c) => walk(c, depth + 1));
  };
  result.groups.forEach((g) => walk(g, 0));
  out.push([
    "Total",
    { n: result.total.count, fmt: "int" },
    ...result.measures.map((x, i) => toCell(x.kind, result.total.values[i])),
  ]);
  return out;
}

export function resultSheet(name: string, result: ReportResult, groupLabel?: string): Sheet {
  const rows = resultGrid(result, groupLabel);
  return { name, header: true, rows, widths: rows[0]!.map((_, i) => (i === 0 ? 30 : 18)) };
}

/** The same grid as plain text, for CSV. */
export function resultCsv(result: ReportResult, groupLabel = "Group") {
  const text = (c: Cell): string =>
    c === null ? "" : typeof c === "object" ? formatCell(c) : String(c);
  const grid = resultGrid(result, groupLabel).map((r) => r.map(text));
  return { header: grid[0]!, rows: grid.slice(1) };
}
const formatCell = (c: { n: number; fmt: "money" | "pct" | "int" }) =>
  c.fmt === "money"
    ? formatValue("money", Math.round(c.n * 100))
    : c.fmt === "pct"
      ? formatValue("percent", Math.round(c.n * 10_000))
      : String(c.n);
