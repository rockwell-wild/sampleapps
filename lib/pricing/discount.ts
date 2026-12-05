import type { PriceAdjust } from "./types";

/** Two discounts applied one after the other (the second comes off the already discounted price). */
export const stackBps = (a: number, b: number): number =>
  Math.round(10_000 - ((10_000 - a) * (10_000 - b)) / 10_000);

/**
 * The deepest effective manual discount an adjustment produces. A ramp's period discounts are taken
 * after the line discount, so a 15% line discount plus a 15% period discount is 27.75% in that period.
 */
export const effectiveDiscountBps = (adjust: PriceAdjust | null | undefined): number => {
  const flat = adjust?.discountBps ?? 0;
  return Math.max(flat, ...(adjust?.periodDiscountBps ?? []).map((p) => stackBps(flat, p)));
};

/**
 * The discount a line is approved on: its manual discount stacked with any shortfall of an edited
 * ramp or uplift against the catalog schedule (`scheduleDiscountBps`, from the priced line).
 */
export const lineDiscountBps = (
  adjust: PriceAdjust | null | undefined,
  pricing: { scheduleDiscountBps?: number } | null | undefined,
): number => stackBps(effectiveDiscountBps(adjust), pricing?.scheduleDiscountBps ?? 0);
