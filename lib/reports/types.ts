/** Reports and dashboards: the shapes. Pure, shared by the API, the engine and the builder. */

export type FieldKind = "text" | "number" | "money" | "percent" | "date" | "bool";
export interface FieldMeta {
  id: string;
  label: string;
  kind: FieldKind;
}
export type Cellv = string | number | boolean | null;
/** One record flattened for reporting. Money is USD minor units, percent is basis points, dates are ISO. */
export type Row = Record<string, Cellv>;

export interface SourceMeta {
  id: string;
  label: string;
  fields: FieldMeta[];
  /** The date a range applies to unless the report picks another. */
  dateField: string | null;
  /** Weighted formulas this source can compute (they need list or cost alongside net). */
  formulas: Formula[];
}

export const FORMATS = { tabular: "Tabular", summary: "Summary", matrix: "Matrix" } as const;
export type Format = keyof typeof FORMATS;

export const OPS = {
  eq: "equals",
  neq: "does not equal",
  contains: "contains",
  not_contains: "does not contain",
  starts: "starts with",
  gt: "greater than",
  gte: "at least",
  lt: "less than",
  lte: "at most",
  between: "between",
  empty: "is blank",
  not_empty: "is not blank",
} as const;
export type Op = keyof typeof OPS;
export const OPS_BY_KIND: Record<FieldKind, Op[]> = {
  text: ["eq", "neq", "contains", "not_contains", "starts", "empty", "not_empty"],
  number: ["eq", "neq", "gt", "gte", "lt", "lte", "between", "empty"],
  money: ["eq", "neq", "gt", "gte", "lt", "lte", "between"],
  percent: ["eq", "neq", "gt", "gte", "lt", "lte", "between"],
  date: ["eq", "neq", "gt", "gte", "lt", "lte", "between", "empty", "not_empty"],
  bool: ["eq"],
};
/** Dates read better as "after" and "before". */
export const DATE_OP_LABEL: Partial<Record<Op, string>> = {
  gt: "after",
  gte: "on or after",
  lt: "before",
  lte: "on or before",
};
export const NO_VALUE_OPS: Op[] = ["empty", "not_empty"];

export interface Filter {
  field: string;
  op: Op;
  value: string;
  /** Upper bound of "between". */
  value2?: string;
}

export const RANGES = {
  all: "All time",
  today: "Today",
  yesterday: "Yesterday",
  this_week: "This week",
  last_week: "Last week",
  this_month: "This month",
  last_month: "Last month",
  this_quarter: "This quarter",
  last_quarter: "Last quarter",
  this_year: "This year",
  last_year: "Last year",
  last_30: "Last 30 days",
  last_90: "Last 90 days",
  next_30: "Next 30 days",
  next_90: "Next 90 days",
} as const;
export type Range = keyof typeof RANGES;

export const BUCKETS = { day: "Day", month: "Month", quarter: "Quarter", year: "Year" } as const;
export type Bucket = keyof typeof BUCKETS;

export interface GroupSpec {
  field: string;
  /** Only for date fields. Defaults to month. */
  bucket?: Bucket;
}

export const FUNCS = {
  count: "Record count",
  sum: "Sum",
  avg: "Average",
  min: "Minimum",
  max: "Maximum",
  wdisc: "Discount (weighted)",
  wmargin: "Margin (weighted)",
} as const;
export type Func = keyof typeof FUNCS;
export type Formula = "wdisc" | "wmargin";

export interface Measure {
  fn: Func;
  /** Required for sum, avg, min and max. */
  field?: string;
}

export const CHARTS = {
  none: "No chart",
  bar: "Bar",
  column: "Column",
  line: "Line",
  donut: "Donut",
  funnel: "Funnel",
} as const;
export type Chart = keyof typeof CHARTS;

export interface SortSpec {
  /** A field id (tabular), "label" or "m0", "m1"… (a measure, for groups). */
  by: string;
  dir: "asc" | "desc";
}

export interface ReportDef {
  name: string;
  description: string;
  folder: string;
  source: string;
  format: Format;
  /** Detail columns, in order. Empty means the source's defaults. */
  columns: string[];
  filters: Filter[];
  logic: "all" | "any";
  dateField: string | null;
  range: Range;
  groups: GroupSpec[];
  colGroup: GroupSpec | null;
  measures: Measure[];
  /** Summary: show the records under each group too. */
  detail: boolean;
  sort: SortSpec | null;
  /** Most groups (or tabular rows) shown. */
  limit: number;
  chart: { type: Chart; measure: number };
}

export interface StoredReport extends ReportDef {
  id: string;
  createdAt: string;
  updatedAt: string;
}

export const MAX_GROUPS = 2;
export const MAX_MEASURES = 4;
export const MAX_FILTERS = 8;
export const MAX_COLUMNS = 12;
export const MAX_LIMIT = 200;
export const MAX_DETAIL_ROWS = 300;
export const MAX_USER_REPORTS = 25;
export const MAX_USER_DASHBOARDS = 8;

export const COMPONENT_TYPES = {
  metric: "Metric",
  gauge: "Gauge",
  bar: "Bar",
  column: "Column",
  line: "Line",
  donut: "Donut",
  funnel: "Funnel",
  table: "Table",
} as const;
export type ComponentType = keyof typeof COMPONENT_TYPES;

export interface DashComponent {
  id: string;
  title: string;
  reportId: string;
  type: ComponentType;
  /** Which of the report's measures to show. */
  measure: number;
  /** Columns of four: 1 is a tile, 4 is full width. */
  width: 1 | 2 | 3 | 4;
  /** Gauge full scale, in display units (dollars, percent or a count). */
  goal: number | null;
}

export interface DashboardDef {
  name: string;
  description: string;
  /** Field ids visitors can filter the whole dashboard by (applied to reports that have the field). */
  filters: string[];
  components: DashComponent[];
}
export interface StoredDashboard extends DashboardDef {
  id: string;
  createdAt: string;
  updatedAt: string;
}

export interface GroupNode {
  key: string;
  label: string;
  count: number;
  values: (number | null)[];
  children?: GroupNode[];
  rows?: Row[];
}

export interface ColumnMeta {
  id: string;
  label: string;
  kind: FieldKind;
}
export interface MeasureMeta {
  label: string;
  kind: FieldKind;
}
export interface ChartData {
  categories: string[];
  series: { name: string; values: (number | null)[] }[];
  kind: FieldKind;
}

export interface ReportResult {
  format: Format;
  columns: ColumnMeta[];
  measures: MeasureMeta[];
  /** Tabular rows. */
  rows: Row[];
  groups: GroupNode[];
  matrix: null | {
    rowLabels: string[];
    colLabels: string[];
    cells: (number | null)[][];
    rowTotals: (number | null)[];
    colTotals: (number | null)[];
    grand: number | null;
    rowKeys: string[];
  };
  total: { count: number; values: (number | null)[] };
  chart: ChartData;
  /** Records that passed the filters. */
  matched: number;
  /** True when groups or rows were cut at the limit. */
  truncated: boolean;
}
