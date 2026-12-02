import type { TraceStep } from "./types";

export interface WaterfallRow {
  key: string;
  label: string;
  /** Invisible spacer under floating bars (minor units). */
  base: number;
  /** Increase magnitude (minor units). */
  up: number;
  /** Decrease magnitude (minor units). */
  down: number;
  /** Full-height bar for totals (list, net, effective net). */
  total: number;
  /** Running total after this row. */
  runningMinor: number;
  marginBps: number | null;
  /** Signed change for floating rows; the total for total rows. */
  valueMinor: number;
}

/**
 * Converts a price trace into waterfall rows: List, each applied adjustment as a floating bar,
 * Net, and (if a rebate applied) Effective net. Skipped steps are omitted (they stay in the table).
 * Pure; all values stay in integer minor units.
 */
export function buildWaterfall(steps: TraceStep[]): WaterfallRow[] {
  const rows: WaterfallRow[] = [];
  let prev = 0;
  const totalRow = (key: string, label: string, s: TraceStep, value: number): WaterfallRow => ({
    key,
    label,
    base: 0,
    up: 0,
    down: 0,
    total: value,
    runningMinor: value,
    marginBps: s.marginBps,
    valueMinor: value,
  });

  for (const s of steps) {
    if (s.kind === "list") {
      rows.push(totalRow(s.id, "List", s, s.runningMinor));
      prev = s.runningMinor;
    } else if (s.kind === "net") {
      rows.push(totalRow(s.id, "Net", s, s.runningMinor));
      prev = s.runningMinor;
    } else if (s.applied && s.deltaMinor !== 0) {
      const d = s.deltaMinor;
      rows.push({
        key: s.id,
        label: s.label,
        base: d > 0 ? prev : s.runningMinor,
        up: d > 0 ? d : 0,
        down: d < 0 ? -d : 0,
        total: 0,
        runningMinor: s.runningMinor,
        marginBps: s.marginBps,
        valueMinor: d,
      });
      prev = s.runningMinor;
      if (s.kind === "rebate") rows.push(totalRow("effective", "Effective net", s, s.runningMinor));
    }
  }
  return rows;
}
