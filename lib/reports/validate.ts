import {
  MAX_COLUMNS,
  MAX_FILTERS,
  MAX_GROUPS,
  MAX_LIMIT,
  MAX_MEASURES,
  OPS_BY_KIND,
  NO_VALUE_OPS,
  type DashboardDef,
  type ReportDef,
  type SourceMeta,
} from "./types";

/**
 * Says what is wrong with a report, or null. Used by the API and the builder, so the builder can
 * only ever save what the server will accept.
 */
export function validateReport(def: ReportDef, meta: SourceMeta | null): string | null {
  if (!meta) return "That report type does not exist";
  const kind = new Map(meta.fields.map((f) => [f.id, f.kind]));
  const label = (id: string) => meta.fields.find((f) => f.id === id)?.label ?? id;
  if (def.filters.length > MAX_FILTERS) return `At most ${MAX_FILTERS} filters`;
  for (const f of def.filters) {
    const k = kind.get(f.field);
    if (!k) return `"${f.field}" is not a field of ${meta.label}`;
    if (!OPS_BY_KIND[k].includes(f.op)) return `${label(f.field)} cannot be filtered that way`;
    if (!NO_VALUE_OPS.includes(f.op) && f.value.trim() === "")
      return `Enter a value to filter ${label(f.field)} by`;
    if (f.op === "between" && !(f.value2 ?? "").trim())
      return `Enter both ends to filter ${label(f.field)} between`;
  }
  if (def.dateField && kind.get(def.dateField) !== "date")
    return `${label(def.dateField)} is not a date`;
  if (def.groups.length > MAX_GROUPS) return `At most ${MAX_GROUPS} groupings`;
  for (const g of [...def.groups, ...(def.colGroup ? [def.colGroup] : [])]) {
    const k = kind.get(g.field);
    if (!k) return `"${g.field}" is not a field of ${meta.label}`;
    if (k !== "text" && k !== "date") return `${label(g.field)} cannot be grouped`;
  }
  if (def.format !== "tabular" && def.groups.length === 0)
    return "Choose a field to group the rows by";
  if (def.format === "matrix" && !def.colGroup) return "Choose a field to group the columns by";
  if (def.measures.length > MAX_MEASURES) return `At most ${MAX_MEASURES} measures`;
  for (const m of def.measures) {
    if (m.fn === "count") continue;
    if (m.fn === "wdisc" || m.fn === "wmargin") {
      if (!meta.formulas.includes(m.fn)) return `${meta.label} cannot compute that`;
      continue;
    }
    const k = m.field ? kind.get(m.field) : undefined;
    if (!k) return "Choose a field to summarize";
    if (k !== "number" && k !== "money" && k !== "percent")
      return `${label(m.field!)} is not a number`;
    if (k === "percent" && m.fn === "sum") return `A percent cannot be added up. Use average.`;
  }
  if (def.columns.length > MAX_COLUMNS) return `At most ${MAX_COLUMNS} columns`;
  for (const c of def.columns) if (!kind.has(c)) return `"${c}" is not a field of ${meta.label}`;
  if (def.limit < 1 || def.limit > MAX_LIMIT) return `Show between 1 and ${MAX_LIMIT} rows`;
  if (def.chart.measure < 0 || def.chart.measure >= Math.max(1, def.measures.length))
    return "The chart uses a measure that does not exist";
  return null;
}

export function validateDashboard(d: DashboardDef, reportExists: (id: string) => boolean) {
  const ids = new Set<string>();
  for (const c of d.components) {
    if (ids.has(c.id)) return "Component ids must be unique";
    ids.add(c.id);
    if (!reportExists(c.reportId)) return `"${c.title}" uses a report that does not exist`;
  }
  return null;
}
