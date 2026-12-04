import { z } from "zod";
import { formatValue } from "./format";
import {
  BUCKETS,
  CHARTS,
  FUNCS,
  OPS,
  RANGES,
  type Bucket,
  type Chart,
  type GroupSpec,
  type Op,
  type ReportDef,
  type ReportResult,
  type SourceMeta,
} from "./types";

const keys = <T extends object>(o: T) =>
  Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];

/**
 * A report as the assistant asks for it: a handful of plain fields instead of the full definition.
 * `groupBy` entries are field ids, dates with a bucket as "created:quarter". The format follows from
 * what is given (no grouping is a list, one or two groupings a summary, `columnsBy` a matrix).
 */
export const compactSpecSchema = z.strictObject({
  name: z.string().trim().min(1).max(80),
  source: z.string().max(40),
  groupBy: z.array(z.string().max(40)).max(2).optional(),
  columnsBy: z.string().max(40).optional(),
  measures: z
    .array(z.strictObject({ fn: z.enum(keys(FUNCS)), field: z.string().max(60).optional() }))
    .max(4)
    .optional(),
  filters: z
    .array(
      z.strictObject({
        field: z.string().max(60),
        op: z.enum(keys(OPS) as [Op, ...Op[]]),
        value: z.string().max(100).optional(),
        value2: z.string().max(100).optional(),
      }),
    )
    .max(8)
    .optional(),
  dateField: z.string().max(60).optional(),
  range: z.enum(keys(RANGES)).optional(),
  columns: z.array(z.string().max(60)).max(12).optional(),
  chart: z.enum(keys(CHARTS)).optional(),
  limit: z.number().int().min(1).max(200).optional(),
});
export type CompactSpec = z.infer<typeof compactSpecSchema>;

function group(s: string, meta: SourceMeta): GroupSpec {
  const [field = "", bucket] = s.split(":");
  const kind = meta.fields.find((f) => f.id === field)?.kind;
  return {
    field,
    bucket:
      kind === "date" ? ((bucket as Bucket) in BUCKETS ? (bucket as Bucket) : "month") : undefined,
  };
}

/** The full definition for a compact spec. It is validated by the same rules as any report afterwards. */
export function specToDef(spec: CompactSpec, meta: SourceMeta): ReportDef {
  const groups = (spec.groupBy ?? []).map((g) => group(g, meta));
  const colGroup = spec.columnsBy ? group(spec.columnsBy, meta) : null;
  const format = groups.length === 0 ? "tabular" : colGroup ? "matrix" : "summary";
  const dateGroup =
    groups[0] && meta.fields.find((f) => f.id === groups[0]!.field)?.kind === "date";
  const chart: Chart = spec.chart ?? (format === "tabular" ? "none" : dateGroup ? "column" : "bar");
  return {
    name: spec.name,
    description: "",
    folder: "My reports",
    source: spec.source,
    format,
    columns: spec.columns ?? [],
    filters: (spec.filters ?? []).map((f) => ({
      field: f.field,
      op: f.op,
      value: f.value ?? "",
      ...(f.value2 === undefined ? {} : { value2: f.value2 }),
    })),
    logic: "all",
    dateField: spec.dateField ?? (spec.range && spec.range !== "all" ? meta.dateField : null),
    range: spec.range ?? "all",
    groups,
    colGroup: format === "matrix" ? colGroup : null,
    measures: spec.measures ?? [{ fn: "count" }],
    detail: false,
    sort: null,
    limit: format === "tabular" ? (spec.limit ?? 25) : (spec.limit ?? 15),
    chart: { type: chart, measure: 0 },
  };
}

const MAX_LINES = 15;

/** A result small enough to give a model: formatted numbers, the top groups, and what was cut. */
export function compactResult(
  r: ReportResult,
  clean: (s: string) => string = (s) => s,
): Record<string, unknown> {
  const fmt = (i: number, v: number | null) => formatValue(r.measures[i]!.kind, v) || "n/a";
  const total = Object.fromEntries(
    r.measures.map((m, i) => [m.label, fmt(i, r.total.values[i] ?? null)]),
  );
  const base = { records: r.matched, total, truncated: r.truncated };
  if (r.matrix) {
    const m = r.matrix;
    const f = (v: number | null) => formatValue(r.measures[0]!.kind, v) || "-";
    return {
      ...base,
      measure: r.measures[0]!.label,
      columns: m.colLabels.map(clean),
      rows: m.rowLabels.slice(0, MAX_LINES).map((l, i) => ({
        label: clean(l),
        cells: m.cells[i]!.map(f),
        total: f(m.rowTotals[i] ?? null),
      })),
    };
  }
  if (r.groups.length) {
    const line = (g: ReportResult["groups"][number]): Record<string, unknown> => ({
      label: clean(g.label),
      records: g.count,
      ...Object.fromEntries(r.measures.map((m, i) => [m.label, fmt(i, g.values[i] ?? null)])),
      ...(g.children ? { then: g.children.slice(0, 8).map(line) } : {}),
    });
    return { ...base, groups: r.groups.slice(0, MAX_LINES).map(line) };
  }
  return {
    ...base,
    columns: r.columns.map((c) => c.label),
    rows: r.rows
      .slice(0, MAX_LINES)
      .map((row) => r.columns.map((c) => clean(formatValue(c.kind, row[c.id])))),
  };
}

/** Facts for a card: the first few groups, one line each. */
export function resultFacts(r: ReportResult, clean: (s: string) => string = (s) => s): string[] {
  const lead = `${r.matched} record${r.matched === 1 ? "" : "s"}`;
  if (r.matrix)
    return [lead, `${r.matrix.rowLabels.length} rows by ${r.matrix.colLabels.length} columns`];
  if (r.groups.length)
    return [
      lead,
      ...r.groups
        .slice(0, 5)
        .map((g) => `${clean(g.label)}: ${formatValue(r.measures[0]!.kind, g.values[0]) || "n/a"}`),
    ];
  return [lead, ...r.columns.slice(0, 1).map(() => `${r.rows.length} shown`)];
}
