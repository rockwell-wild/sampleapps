import type { PricedLine } from "./types";

/**
 * The list price a line's savings and discount are measured from: after its ramp or uplift schedule,
 * before any discount. A line stored before `scheduledListMinor` existed falls back to its gross list.
 */
export const listOf = (p: Pick<PricedLine, "grossListMinor" | "scheduledListMinor">): number =>
  p.scheduledListMinor ?? p.grossListMinor;
