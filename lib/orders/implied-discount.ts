import { MAX_MANUAL_DISCOUNT_BPS } from "@/lib/pricing/types";
import { whatIf } from "./deal-health";
import type { Order } from "./types";

/**
 * Turns a customer's target total into a discount, using only the pricing engine. The model never does
 * this arithmetic: code searches for the smallest whole-basis-point flat discount (the same flat discount
 * `adjust_order_pricing` applies to every line) whose engine-priced net is at or below the target, then
 * prices the order again at that discount to confirm it. Tiers, ramps, promotions and rounding all come
 * from the engine, so whatever it returns is a price the server will actually produce.
 */
export type ImpliedDiscount =
  /** The order is already at or below the target with no discount. */
  | { kind: "met"; bps: 0; netMinor: number }
  /** The smallest discount that reaches the target, and the net it produces (verified). */
  | { kind: "discount"; bps: number; netMinor: number; targetMinor: number }
  /** Even the largest negotiated discount leaves the order above the target. */
  | { kind: "beyond_limit"; limitBps: number; netAtLimitMinor: number }
  /** A line could not be repriced, so no answer is given. */
  | { kind: "not_priceable" };

export function impliedDiscountBps(
  order: Order,
  targetMinor: number,
  limitBps: number = MAX_MANUAL_DISCOUNT_BPS,
): ImpliedDiscount {
  if (!Number.isInteger(targetMinor) || targetMinor < 0 || !order.lines.length)
    return { kind: "not_priceable" };
  const cache = new Map<number, number | null>();
  const netAt = (bps: number): number | null => {
    if (!cache.has(bps)) cache.set(bps, whatIf(order, bps)?.netMinor ?? null);
    return cache.get(bps)!;
  };

  const base = netAt(0);
  if (base === null) return { kind: "not_priceable" };
  if (base <= targetMinor) return { kind: "met", bps: 0, netMinor: base };
  const atLimit = netAt(limitBps);
  if (atLimit === null) return { kind: "not_priceable" };
  if (atLimit > targetMinor) return { kind: "beyond_limit", limitBps, netAtLimitMinor: atLimit };

  // Net falls as the discount grows. Binary search for the first bps at or below the target...
  let lo = 0;
  let hi = limitBps;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    const n = netAt(mid);
    if (n === null) return { kind: "not_priceable" };
    if (n <= targetMinor) hi = mid;
    else lo = mid;
  }
  // ...then step down while a smaller discount still meets it, in case rounding made a flat spot.
  let bps = hi;
  while (bps > 1) {
    const n = netAt(bps - 1);
    if (n === null || n > targetMinor) break;
    bps -= 1;
  }
  // Verify with a fresh pricing run, not the cache.
  const verified = whatIf(order, bps)?.netMinor;
  if (verified === undefined || verified > targetMinor) return { kind: "not_priceable" };
  return { kind: "discount", bps, netMinor: verified, targetMinor };
}
