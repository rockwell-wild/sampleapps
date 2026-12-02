import type { DeltaLine } from "./types";

/** "212 of 365 days" for a part of a term; "943 days at the annual (365-day) rate" when a co-term runs longer than a year. */
export function prorationText(p: DeltaLine["proration"]): string {
  if (!p) return "Not prorated";
  return p.remainingDays <= p.totalDays
    ? `${p.remainingDays} of ${p.totalDays} days`
    : `${p.remainingDays} days at the annual (${p.totalDays}-day) rate`;
}
