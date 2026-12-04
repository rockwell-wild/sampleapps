import { bucketBounds, bucketKey, formatDateLike } from "./format";
import {
  FUNCS,
  MAX_DETAIL_ROWS,
  type ChartData,
  type ColumnMeta,
  type FieldKind,
  type FieldMeta,
  type Filter,
  type GroupNode,
  type GroupSpec,
  type Measure,
  type MeasureMeta,
  type Range,
  type ReportDef,
  type ReportResult,
  type Row,
  type SourceMeta,
} from "./types";
import { DEFAULT_COLUMNS, ORDER_STATUSES } from "./catalog";

const iso = (d: Date) => d.toISOString().slice(0, 10);
const utc = (s: string) => new Date(`${s}T00:00:00Z`);
const addDays = (s: string, n: number) => iso(new Date(utc(s).getTime() + n * 86_400_000));

/** The first and last day (inclusive) of a range, relative to `today`. Weeks start on Sunday. */
export function rangeBounds(range: Range, today: string): [string, string] | null {
  const d = utc(today);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  const span = (mm: number, n: number): [string, string] => [
    iso(new Date(Date.UTC(y, mm, 1))),
    iso(new Date(Date.UTC(y, mm + n, 0))),
  ];
  switch (range) {
    case "all":
      return null;
    case "today":
      return [today, today];
    case "yesterday":
      return [addDays(today, -1), addDays(today, -1)];
    case "this_week": {
      const s = addDays(today, -d.getUTCDay());
      return [s, addDays(s, 6)];
    }
    case "last_week": {
      const s = addDays(today, -d.getUTCDay() - 7);
      return [s, addDays(s, 6)];
    }
    case "this_month":
      return span(m, 1);
    case "last_month":
      return span(m - 1, 1);
    case "this_quarter":
      return span(Math.floor(m / 3) * 3, 3);
    case "last_quarter":
      return span(Math.floor(m / 3) * 3 - 3, 3);
    case "this_year":
      return [`${y}-01-01`, `${y}-12-31`];
    case "last_year":
      return [`${y - 1}-01-01`, `${y - 1}-12-31`];
    case "last_30":
      return [addDays(today, -29), today];
    case "last_90":
      return [addDays(today, -89), today];
    case "next_30":
      return [today, addDays(today, 30)];
    case "next_90":
      return [today, addDays(today, 90)];
  }
}

const isNum = (k: FieldKind) => k === "number" || k === "money" || k === "percent";
/** Money is typed in dollars and percent in percent; rows hold minor units and basis points. */
function parseNum(kind: FieldKind, s: string): number | null {
  if (s.trim() === "" || Number.isNaN(Number(s))) return null;
  const n = Number(s);
  return kind === "money" || kind === "percent" ? Math.round(n * 100) : n;
}

function matchOne(row: Row, flt: Filter, kind: FieldKind): boolean {
  const v = row[flt.field];
  const blank = v === null || v === undefined || v === "";
  if (flt.op === "empty") return blank;
  if (flt.op === "not_empty") return !blank;
  if (isNum(kind) || kind === "date") {
    const date = kind === "date";
    const want = date ? flt.value : parseNum(kind, flt.value);
    const want2 = date ? (flt.value2 ?? "") : parseNum(kind, flt.value2 ?? "");
    if (want === null || want === "") return false;
    if (blank) return flt.op === "neq";
    const x = date ? String(v) : Number(v);
    switch (flt.op) {
      case "eq":
        return x === want;
      case "neq":
        return x !== want;
      case "gt":
        return x > want;
      case "gte":
        return x >= want;
      case "lt":
        return x < want;
      case "lte":
        return x <= want;
      case "between":
        return want2 !== null && want2 !== "" && x >= want && x <= want2;
      default:
        return false;
    }
  }
  const s = blank ? "" : String(v).toLowerCase();
  const w = flt.value.toLowerCase();
  switch (flt.op) {
    case "eq":
      return s === w;
    case "neq":
      return s !== w;
    case "contains":
      return s.includes(w);
    case "not_contains":
      return !s.includes(w);
    case "starts":
      return s.startsWith(w);
    default:
      return false;
  }
}

/** Filters that name no field of this source are ignored, so a stale saved report still runs. */
export function applyFilters(
  rows: Row[],
  filters: Filter[],
  logic: "all" | "any",
  fields: FieldMeta[],
): Row[] {
  const kinds = new Map(fields.map((f) => [f.id, f.kind]));
  const live = filters.filter((f) => kinds.has(f.field));
  if (!live.length) return rows;
  return rows.filter((r) => {
    const test = (f: Filter) => matchOne(r, f, kinds.get(f.field)!);
    return logic === "any" ? live.some(test) : live.every(test);
  });
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const nums = (rows: Row[], field: string) =>
  rows.map((r) => r[field]).filter((v): v is number => typeof v === "number");

export function measureValue(m: Measure, rows: Row[]): number | null {
  switch (m.fn) {
    case "count":
      return rows.length;
    case "sum": {
      const xs = nums(rows, m.field ?? "");
      return xs.length ? sum(xs) : null;
    }
    case "avg": {
      const xs = nums(rows, m.field ?? "");
      return xs.length ? Math.round((sum(xs) / xs.length) * 100) / 100 : null;
    }
    case "min": {
      const xs = nums(rows, m.field ?? "");
      return xs.length ? Math.min(...xs) : null;
    }
    case "max": {
      const xs = nums(rows, m.field ?? "");
      return xs.length ? Math.max(...xs) : null;
    }
    case "wdisc": {
      const list = sum(nums(rows, "list"));
      return list > 0 ? Math.round(((list - sum(nums(rows, "net"))) / list) * 10_000) : null;
    }
    case "wmargin": {
      const net = sum(nums(rows, "net"));
      return net > 0 ? Math.round(((net - sum(nums(rows, "cost"))) / net) * 10_000) : null;
    }
  }
}

export function measureMeta(m: Measure, fields: FieldMeta[]): MeasureMeta {
  const fld = fields.find((f) => f.id === m.field);
  if (m.fn === "count") return { label: FUNCS.count, kind: "number" };
  if (m.fn === "wdisc" || m.fn === "wmargin") return { label: FUNCS[m.fn], kind: "percent" };
  return {
    label: `${FUNCS[m.fn]} of ${fld?.label ?? m.field ?? "?"}`,
    kind: fld?.kind === "money" || fld?.kind === "percent" ? fld.kind : "number",
  };
}

/** The order stages happen in, so a funnel reads top to bottom. */
const STAGES: Record<string, string[]> = {
  "orders.status": ORDER_STATUSES,
  "lines.status": ORDER_STATUSES,
  "contracts.status": ["Draft", "In review", "Approved", "Signed", "Active"],
  "amendments.status": ["Draft", "Applied"],
  "obligations.status": ["Open", "In progress", "Blocked", "Done", "Waived"],
  "obligations.priority": ["Urgent", "High", "Normal", "Low"],
};
const stageIndex = (stages: string[], k: string) => {
  const i = stages.findIndex((s) => s.toLowerCase() === k.toLowerCase());
  return i < 0 ? 99 : i;
};

function keyOf(row: Row, g: GroupSpec, kind: FieldKind): string {
  const v = row[g.field];
  if (v === null || v === undefined || v === "") return "(blank)";
  if (kind === "date") return bucketKey(String(v), g.bucket ?? "month");
  return String(v);
}
const labelOf = (key: string, kind: FieldKind) => (kind === "date" ? formatDateLike(key) : key);

function sortNodes(
  nodes: GroupNode[],
  source: string,
  g: GroupSpec,
  kind: FieldKind,
  sort: ReportDef["sort"],
) {
  const stages = STAGES[`${source}.${g.field}`];
  const by = sort?.by;
  const mi = by && /^m\d+$/.test(by) ? Number(by.slice(1)) : null;
  if (mi !== null) {
    const dir = sort?.dir === "asc" ? 1 : -1;
    nodes.sort(
      (a, b) =>
        dir * ((a.values[mi] ?? -Infinity) - (b.values[mi] ?? -Infinity)) ||
        a.key.localeCompare(b.key),
    );
  } else if (by === "label")
    nodes.sort((a, b) => (sort?.dir === "desc" ? -1 : 1) * a.key.localeCompare(b.key));
  else if (kind === "date") nodes.sort((a, b) => a.key.localeCompare(b.key));
  else if (stages)
    nodes.sort(
      (a, b) => stageIndex(stages, a.key) - stageIndex(stages, b.key) || a.key.localeCompare(b.key),
    );
  else
    nodes.sort(
      (a, b) =>
        (b.values[0] ?? -Infinity) - (a.values[0] ?? -Infinity) || a.key.localeCompare(b.key),
    );
}

interface Ctx {
  def: ReportDef;
  groups: GroupSpec[];
  meta: SourceMeta;
  measures: Measure[];
  kinds: Map<string, FieldKind>;
  detail: { left: number };
}

function buildGroups(rows: Row[], depth: number, c: Ctx): GroupNode[] {
  const spec = c.groups[depth]!;
  const kind = c.kinds.get(spec.field) ?? "text";
  const buckets = new Map<string, Row[]>();
  for (const r of rows) {
    const k = keyOf(r, spec, kind);
    const list = buckets.get(k);
    if (list) list.push(r);
    else buckets.set(k, [r]);
  }
  const nodes: GroupNode[] = [...buckets.entries()].map(([key, rs]) => {
    const node: GroupNode = {
      key,
      label: labelOf(key, kind),
      count: rs.length,
      values: c.measures.map((m) => measureValue(m, rs)),
    };
    if (depth + 1 < c.groups.length) node.children = buildGroups(rs, depth + 1, c);
    else if (c.def.detail && c.def.format === "summary" && c.detail.left > 0) {
      node.rows = rs.slice(0, Math.min(50, c.detail.left));
      c.detail.left -= node.rows.length;
    }
    return node;
  });
  sortNodes(nodes, c.meta.id, spec, kind, depth === 0 ? c.def.sort : null);
  return nodes;
}

const EMPTY_CHART: ChartData = { categories: [], series: [], kind: "number" };

export function runReport(
  def: ReportDef,
  meta: SourceMeta,
  allRows: Row[],
  today: string,
  extra?: { filters?: Filter[]; range?: Range },
): ReportResult {
  const kinds = new Map(meta.fields.map((f) => [f.id, f.kind]));
  const measures: Measure[] = def.measures.length ? def.measures : [{ fn: "count" }];
  const measureMetas = measures.map((m) => measureMeta(m, meta.fields));

  let rows = applyFilters(allRows, def.filters, def.logic, meta.fields);
  const dateField = def.dateField && kinds.get(def.dateField) === "date" ? def.dateField : null;
  const range = extra?.range && extra.range !== "all" ? extra.range : def.range;
  const bounds = dateField ? rangeBounds(range, today) : null;
  if (bounds)
    rows = rows.filter((r) => {
      const v = r[dateField!];
      return typeof v === "string" && v >= bounds[0] && v <= bounds[1];
    });
  if (extra?.filters?.length) rows = applyFilters(rows, extra.filters, "all", meta.fields);

  const wanted = def.columns.length ? def.columns : (DEFAULT_COLUMNS[meta.id] ?? []);
  const known = wanted.filter((id) => kinds.has(id));
  const cols = (known.length ? known : meta.fields.slice(0, 6).map((f) => f.id)).map(
    (id): ColumnMeta => {
      const fld = meta.fields.find((x) => x.id === id)!;
      return { id, label: fld.label, kind: fld.kind };
    },
  );
  const total = { count: rows.length, values: measures.map((m) => measureValue(m, rows)) };
  const base = {
    format: def.format,
    columns: cols,
    measures: measureMetas,
    total,
    matched: rows.length,
  };
  const mIdx = Math.max(0, Math.min(measures.length - 1, def.chart.measure));
  const chartKind = measureMetas[mIdx]!.kind;
  const groupsOk = def.groups.filter((g) => kinds.has(g.field)).slice(0, 2);

  if (def.format === "tabular" || groupsOk.length === 0) {
    let out = rows;
    const s = def.sort;
    if (s && kinds.has(s.by)) {
      const k = kinds.get(s.by)!;
      const dir = s.dir === "asc" ? 1 : -1;
      out = [...rows].sort((a, b) => {
        const x = a[s.by];
        const y = b[s.by];
        if (x === null || x === undefined) return 1;
        if (y === null || y === undefined) return -1;
        return dir * (isNum(k) ? Number(x) - Number(y) : String(x).localeCompare(String(y)));
      });
    }
    return {
      ...base,
      rows: out.slice(0, def.limit),
      groups: [],
      matrix: null,
      chart: EMPTY_CHART,
      truncated: out.length > def.limit,
    };
  }

  const ctx: Ctx = {
    def,
    groups: groupsOk,
    meta,
    measures,
    kinds,
    detail: { left: MAX_DETAIL_ROWS },
  };

  const colSpec = def.colGroup && kinds.has(def.colGroup.field) ? def.colGroup : null;
  if (def.format === "matrix" && colSpec) {
    const rowSpec = groupsOk[0]!;
    const rowKind = kinds.get(rowSpec.field)!;
    const colKind = kinds.get(colSpec.field)!;
    const m = measures[mIdx]!;
    const rowGroups = new Map<string, Row[]>();
    const colKeys = new Set<string>();
    for (const r of rows) {
      const rk = keyOf(r, rowSpec, rowKind);
      colKeys.add(keyOf(r, colSpec, colKind));
      const list = rowGroups.get(rk);
      if (list) list.push(r);
      else rowGroups.set(rk, [r]);
    }
    const rowNodes: GroupNode[] = [...rowGroups.entries()].map(([key, rs]) => ({
      key,
      label: labelOf(key, rowKind),
      count: rs.length,
      values: [measureValue(m, rs)],
    }));
    sortNodes(rowNodes, meta.id, rowSpec, rowKind, def.sort);
    const shown = rowNodes.slice(0, def.limit);
    const stages = STAGES[`${meta.id}.${colSpec.field}`];
    const cKeys = [...colKeys].sort((a, b) =>
      stages
        ? stageIndex(stages, a) - stageIndex(stages, b) || a.localeCompare(b)
        : a.localeCompare(b),
    );
    const cells = shown.map((rn) =>
      cKeys.map((ck) => {
        const rs = (rowGroups.get(rn.key) ?? []).filter((r) => keyOf(r, colSpec, colKind) === ck);
        return rs.length ? measureValue(m, rs) : null;
      }),
    );
    const colLabels = cKeys.map((k) => labelOf(k, colKind));
    return {
      ...base,
      rows: [],
      groups: [],
      matrix: {
        rowKeys: shown.map((r) => r.key),
        rowLabels: shown.map((r) => r.label),
        colLabels,
        cells,
        rowTotals: shown.map((r) => r.values[0] ?? null),
        colTotals: cKeys.map((ck) =>
          measureValue(
            m,
            rows.filter((r) => keyOf(r, colSpec, colKind) === ck),
          ),
        ),
        grand: total.values[mIdx] ?? null,
      },
      chart: {
        categories: shown.map((r) => r.label),
        series: colLabels.map((name, ci) => ({
          name,
          values: cells.map((row) => row[ci] ?? null),
        })),
        kind: chartKind,
      },
      truncated: rowNodes.length > shown.length,
    };
  }

  const all = buildGroups(rows, 0, ctx);
  const shown = all.slice(0, def.limit);
  let chart: ChartData;
  if (shown.some((g) => g.children)) {
    const names = [...new Set(shown.flatMap((g) => g.children?.map((c) => c.key) ?? []))];
    const level2Kind = kinds.get(groupsOk[1]!.field) ?? "text";
    chart = {
      categories: shown.map((g) => g.label),
      series: names.map((n) => ({
        name: labelOf(n, level2Kind),
        values: shown.map((g) => g.children?.find((c) => c.key === n)?.values[mIdx] ?? null),
      })),
      kind: chartKind,
    };
  } else
    chart = {
      categories: shown.map((g) => g.label),
      series: [
        { name: measureMetas[mIdx]!.label, values: shown.map((g) => g.values[mIdx] ?? null) },
      ],
      kind: chartKind,
    };
  return {
    ...base,
    rows: [],
    groups: shown,
    matrix: null,
    chart,
    truncated: all.length > shown.length,
  };
}

/** The filters that show the records behind one group, for drilling in from a chart or table. */
export function drillFilters(def: ReportDef, key: string, meta: SourceMeta): Filter[] {
  const g = def.groups[0];
  if (!g) return [];
  const kind = meta.fields.find((f) => f.id === g.field)?.kind;
  if (kind === "date") {
    const b = bucketBounds(key);
    return b ? [{ field: g.field, op: "between", value: b[0], value2: b[1] }] : [];
  }
  if (key === "(blank)") return [{ field: g.field, op: "empty", value: "" }];
  return [{ field: g.field, op: "eq", value: key }];
}
