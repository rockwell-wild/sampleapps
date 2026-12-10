import {
  DATE_OP_LABEL,
  OPS,
  type FieldMeta,
  type GroupSpec,
  type Op,
  type ReportDef,
  type SourceMeta,
} from "@/lib/reports/types";

/** A report draft: defaults, the saved shape, and which fields can group, sum or filter. Pure. */

export type Source = SourceMeta & { options: Record<string, string[]>; records: number };
export type Loaded = ReportDef & { id?: string; standard?: boolean };

const DEF_KEYS: (keyof ReportDef)[] = [
  "name",
  "description",
  "folder",
  "source",
  "format",
  "columns",
  "filters",
  "logic",
  "dateField",
  "range",
  "groups",
  "colGroup",
  "measures",
  "detail",
  "sort",
  "limit",
  "chart",
];
export const toDef = (x: Loaded): ReportDef =>
  Object.fromEntries(DEF_KEYS.map((k) => [k, x[k]])) as unknown as ReportDef;

export function blank(meta: Source): ReportDef {
  return {
    name: `New ${meta.label.toLowerCase()} report`,
    description: "",
    folder: "My reports",
    source: meta.id,
    format: "tabular",
    columns: [],
    filters: [],
    logic: "all",
    dateField: meta.dateField,
    range: "all",
    groups: [],
    colGroup: null,
    measures: [{ fn: "count" }],
    detail: false,
    sort: null,
    limit: 50,
    chart: { type: "bar", measure: 0 },
  };
}

export const groupable = (f: FieldMeta) => f.kind === "text" || f.kind === "date";
export const summable = (f: FieldMeta) =>
  f.kind === "number" || f.kind === "money" || f.kind === "percent";
export const opLabel = (op: Op, kind: FieldMeta["kind"]) =>
  (kind === "date" && DATE_OP_LABEL[op]) || OPS[op];

export const fixBucket = (g: GroupSpec, fields: FieldMeta[]): GroupSpec => ({
  field: g.field,
  bucket: fields.find((f) => f.id === g.field)?.kind === "date" ? (g.bucket ?? "month") : undefined,
});
