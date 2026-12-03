import { RAMP_PERIOD_MONTHS, type RampPeriod } from "./types";

/** Labels for each ramp period of a term, e.g. "Year 2", "Y1 Q3", "Y2 M5". */
export function periodLabels(termMonths: number, period: RampPeriod): string[] {
  const pm = RAMP_PERIOD_MONTHS[period];
  return Array.from({ length: Math.floor(termMonths / pm) }, (_, i) => {
    const start = i * pm;
    const y = Math.floor(start / 12) + 1;
    const within = start % 12;
    return pm === 12 ? `Year ${y}` : pm === 3 ? `Y${y} Q${within / 3 + 1}` : `Y${y} M${within + 1}`;
  });
}

/** The catalog's share for each period: every period takes its contract year's share. */
export function defaultRampBps(
  years: Array<{ bps: number }>,
  termMonths: number,
  period: RampPeriod,
): number[] {
  if (years.length === 0) return [];
  const pm = RAMP_PERIOD_MONTHS[period];
  return Array.from(
    { length: Math.floor(termMonths / pm) },
    (_, i) => years[Math.min(Math.floor((i * pm) / 12), years.length - 1)]!.bps,
  );
}
