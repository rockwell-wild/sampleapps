import type { ChartData, GroupNode, ReportResult } from "./types";

/** Chart data for any one of a result's measures (a dashboard component picks its own). */
export function chartFor(result: ReportResult, measure: number): ChartData {
  if (result.matrix || result.groups.length === 0) return result.chart;
  const i = Math.max(0, Math.min(result.measures.length - 1, measure));
  const kind = result.measures[i]!.kind;
  const groups = result.groups;
  if (groups.some((g) => g.children)) {
    const names = [
      ...new Map(
        groups.flatMap((g) => g.children ?? []).map((c): [string, GroupNode] => [c.key, c]),
      ).values(),
    ];
    return {
      categories: groups.map((g) => g.label),
      series: names.map((n) => ({
        name: n.label,
        values: groups.map((g) => g.children?.find((c) => c.key === n.key)?.values[i] ?? null),
      })),
      kind,
    };
  }
  return {
    categories: groups.map((g) => g.label),
    series: [{ name: result.measures[i]!.label, values: groups.map((g) => g.values[i] ?? null) }],
    kind,
  };
}

/** One value per category: a single series as is, or the stacked series added together. */
export const totals = (c: ChartData): number[] =>
  c.categories.map((_, i) => c.series.reduce((a, s) => a + Math.max(0, s.values[i] ?? 0), 0));
