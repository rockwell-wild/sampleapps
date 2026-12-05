import { listOf } from "@/lib/pricing/list";
import type { PricedLine } from "@/lib/pricing/types";

/** The sums every order view and handler needs, from one pass over the lines. All in minor units. */
export interface Totals {
  /** After the ramp or uplift schedule, before discounts: what savings are measured from. */
  list: number;
  net: number;
  cost: number;
  rebate: number;
  /** Margin over net in basis points, or null when net is zero. */
  marginBps: number | null;
}

export function totalsOf(lines: readonly { pricing: PricedLine }[]): Totals {
  let list = 0;
  let net = 0;
  let cost = 0;
  let rebate = 0;
  for (const { pricing: p } of lines) {
    list += listOf(p);
    net += p.netTotalMinor;
    cost += p.costTotalMinor;
    rebate += p.rebateMinor;
  }
  return { list, net, cost, rebate, marginBps: marginBps(net, cost) };
}

/** The order's net total: the figure lists, approvals and the contract rule all read. */
export const orderNet = (order: { lines: readonly { pricing: PricedLine }[] }): number =>
  totalsOf(order.lines).net;

export const marginBps = (net: number, cost: number): number | null =>
  net > 0 ? Math.round(((net - cost) / net) * 10_000) : null;
