import "server-only";
import { PRODUCTS } from "@/lib/catalog";
import {
  APPROVAL_DISCOUNT_BPS,
  MAX_MANUAL_DISCOUNT_BPS,
  type PriceAdjust,
} from "@/lib/pricing/types";
import { deepestDiscountBps } from "./approval";
import { repriceLine } from "./lines";
import type { Order, OrderLine } from "./types";
import { listOf } from "@/lib/pricing/list";

export type PlanEdit = { lineId: string; adjust: PriceAdjust | null };

export interface PlanOption {
  id: string;
  label: string;
  detail: string;
  /** True when this option reaches the goal (target price) inside the margin floor. */
  withinFloor: boolean;
  /** True when the option reaches the target (always true for Smart Price). */
  reachesTarget: boolean;
  edits: PlanEdit[];
  netBefore: number;
  netAfter: number;
  marginAfterBps: number | null;
  blendedDiscountBps: number;
  linesBelowFloor: number;
  linesBelowCost: number;
  needsApproval: boolean;
  /** Net above the target, when the option falls short. */
  shortfallMinor: number;
}

export interface Comparable {
  orderNumber: string;
  account: string;
  netMinor: number;
  discountBps: number;
  lines: number;
}

export interface LineEvidence {
  lineId: string;
  productName: string;
  recommendedBps: number;
  count: number;
  lowBps: number;
  highBps: number;
  basis: "product" | "category" | "all deals" | "none";
  confidence: "high" | "medium" | "low";
}

export interface SmartEvidence {
  deals: number;
  lines: number;
  medianBps: number;
  lowBps: number;
  highBps: number;
  confidence: "high" | "medium" | "low";
  similar: Comparable[];
  perLine: LineEvidence[];
}

const withDiscount = (l: OrderLine, bps: number, reason: string): PriceAdjust | null => {
  const { discountBps: _d, discountReason: _r, ...rest } = l.adjust ?? {};
  void _d;
  void _r;
  const next: PriceAdjust = {
    ...rest,
    ...(bps > 0 ? { discountBps: bps, discountReason: reason } : {}),
  };
  return Object.keys(next).length ? next : null;
};

const curBps = (l: OrderLine) => l.adjust?.discountBps ?? 0;
const categoryOf = (l: OrderLine) =>
  PRODUCTS.find((p) => p.id === l.productId)?.category ?? "Other";

function priced(order: Order, l: OrderLine, bps: number, reason: string) {
  const adjust = withDiscount(l, bps, reason);
  const r = repriceLine(order, l, { adjust });
  return r.ok ? { adjust, line: r.line } : null;
}

const marginOf = (net: number, cost: number) =>
  net > 0 ? Math.round(((net - cost) / net) * 10_000) : null;

/** The deepest discount on this line (at or above its current one) that keeps its margin at the floor. */
function headroomBps(order: Order, l: OrderLine, floorBps: number, ceilBps: number): number {
  const cur = curBps(l);
  let lo = cur;
  let hi = Math.max(cur, ceilBps);
  const ok = (bps: number) => {
    const p = priced(order, l, bps, "probe");
    if (!p) return false;
    const m = marginOf(p.line.pricing.netTotalMinor, p.line.pricing.costTotalMinor);
    return m !== null && m >= floorBps;
  };
  if (!ok(hi)) {
    while (hi - lo > 10) {
      const mid = Math.floor((lo + hi) / 2);
      if (ok(mid)) lo = mid;
      else hi = mid;
    }
    return lo;
  }
  return hi;
}

function build(
  order: Order,
  targets: Map<string, number>,
  reason: string,
  floorBps: number,
  base: Pick<PlanOption, "id" | "label" | "detail" | "withinFloor">,
  targetNet: number | null,
): PlanOption | null {
  const edits: PlanEdit[] = [];
  let net = 0;
  let cost = 0;
  let netBefore = 0;
  let list = 0;
  let below = 0;
  let belowCost = 0;
  let maxBps = 0;
  for (const l of order.lines) {
    netBefore += l.pricing.netTotalMinor;
    const bps = targets.get(l.id);
    if (bps === undefined || bps === curBps(l)) {
      net += l.pricing.netTotalMinor;
      cost += l.pricing.costTotalMinor;
      list += listOf(l.pricing);
      maxBps = Math.max(maxBps, deepestDiscountBps(l));
      continue;
    }
    const p = priced(order, l, bps, reason);
    if (!p) return null;
    edits.push({ lineId: l.id, adjust: p.adjust });
    net += p.line.pricing.netTotalMinor;
    cost += p.line.pricing.costTotalMinor;
    list += listOf(p.line.pricing);
    maxBps = Math.max(maxBps, deepestDiscountBps(p.line));
    const m = marginOf(p.line.pricing.netTotalMinor, p.line.pricing.costTotalMinor);
    if (m !== null && m < floorBps) below++;
    if (p.line.pricing.netTotalMinor < p.line.pricing.costTotalMinor) belowCost++;
  }
  return {
    ...base,
    reachesTarget: targetNet === null || net <= targetNet,
    edits,
    netBefore,
    netAfter: net,
    marginAfterBps: marginOf(net, cost),
    blendedDiscountBps: list > 0 ? Math.round(((list - net) / list) * 10_000) : 0,
    linesBelowFloor: below,
    linesBelowCost: belowCost,
    needsApproval: maxBps > APPROVAL_DISCOUNT_BPS,
    shortfallMinor: targetNet === null ? 0 : Math.max(0, net - targetNet),
  };
}

/** Scale each line's discount from its current value toward `ceil[i]` by t in [0, 1]. */
function scaled(order: Order, ceil: Map<string, number>, t: number) {
  const m = new Map<string, number>();
  for (const l of order.lines) {
    const c = curBps(l);
    const top = ceil.get(l.id) ?? c;
    m.set(l.id, Math.round(c + (top - c) * t));
  }
  return m;
}

function netAt(order: Order, targets: Map<string, number>): number {
  let net = 0;
  for (const l of order.lines) {
    const bps = targets.get(l.id) ?? curBps(l);
    const p = bps === curBps(l) ? { line: l } : priced(order, l, bps, "probe");
    net += p ? p.line.pricing.netTotalMinor : l.pricing.netTotalMinor;
  }
  return net;
}

/** The smallest scale in [0, 1] whose net is at or under the target, or null when even 1 misses. */
function minScale(order: Order, ceil: Map<string, number>, targetNet: number): number | null {
  if (netAt(order, scaled(order, ceil, 1)) > targetNet) return null;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    if (netAt(order, scaled(order, ceil, mid)) <= targetNet) hi = mid;
    else lo = mid;
  }
  return hi;
}

/**
 * Discount the cart to a target net price without breaking the margin floor on any line. When the
 * target cannot be reached inside the floor, return the best options instead of a single answer.
 */
export function solveTarget(order: Order, targetNetMinor: number, floorBps: number): PlanOption[] {
  const netNow = order.lines.reduce((a, l) => a + l.pricing.netTotalMinor, 0);
  const reason = "Target price";
  if (targetNetMinor >= netNow) return [];
  const within = new Map(
    order.lines.map((l) => [l.id, headroomBps(order, l, floorBps, MAX_MANUAL_DISCOUNT_BPS)]),
  );
  const out: PlanOption[] = [];
  const t = minScale(order, within, targetNetMinor);
  if (t !== null) {
    const o = build(
      order,
      scaled(order, within, t),
      reason,
      floorBps,
      {
        id: "target-within-floor",
        label: "Reach the target and keep margin",
        detail:
          "Discounts are spread in proportion to each line's margin headroom, so no line drops below the floor.",
        withinFloor: true,
      },
      targetNetMinor,
    );
    if (o) out.push(o);
    return out;
  }
  const best = build(
    order,
    scaled(order, within, 1),
    reason,
    floorBps,
    {
      id: "best-within-floor",
      label: "Closest price that keeps margin",
      detail:
        "Every line is discounted as far as the margin floor allows. This is the lowest price inside policy.",
      withinFloor: true,
    },
    targetNetMinor,
  );
  if (best) out.push(best);
  const all = new Map(order.lines.map((l) => [l.id, Math.max(curBps(l), MAX_MANUAL_DISCOUNT_BPS)]));
  const t2 = minScale(order, all, targetNetMinor);
  if (t2 !== null) {
    const o = build(
      order,
      scaled(order, all, t2),
      reason,
      floorBps,
      {
        id: "target-relaxed",
        label: "Reach the target and relax margin",
        detail:
          "Discounts go deeper than the floor allows on some lines. Needs approval and may sit below cost.",
        withinFloor: false,
      },
      targetNetMinor,
    );
    if (o) out.push(o);
  }
  return out;
}

export interface WonLine {
  productId: string;
  category: string;
  qty: number;
  discountBps: number;
  orderNumber: string;
}
export interface WonDeal {
  orderNumber: string;
  account: string;
  currency: string;
  netMinor: number;
  discountBps: number;
  lines: WonLine[];
}

/** Summarize a signed order as a prior won deal (money in the order's own currency). */
export function toWonDeal(o: Order, account: string): WonDeal {
  const list = o.lines.reduce((a, l) => a + listOf(l.pricing), 0);
  const net = o.lines.reduce((a, l) => a + l.pricing.netTotalMinor, 0);
  return {
    orderNumber: o.number,
    account,
    currency: o.currency,
    netMinor: net,
    discountBps: list > 0 ? Math.round(((list - net) / list) * 10_000) : 0,
    lines: o.lines.map((l) => ({
      productId: l.productId,
      category: categoryOf(l),
      qty: l.qty,
      discountBps: curBps(l),
      orderNumber: o.number,
    })),
  };
}

const pctile = (sorted: number[], p: number) =>
  sorted.length
    ? sorted[Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1) + 0.5))]!
    : 0;
const sortedBps = (xs: number[]) => [...xs].sort((a, b) => a - b);

/**
 * Recommend a discount for each line from what was actually conceded on similar lines in prior won
 * deals: same product at a similar quantity first, then the same category, then all deals. Capped
 * by the margin floor.
 */
export function smartPrice(
  order: Order,
  deals: WonDeal[],
  floorBps: number,
): { option: PlanOption; evidence: SmartEvidence } | null {
  const won = deals.flatMap((d) => d.lines);
  if (!won.length) return null;
  const perLine: LineEvidence[] = [];
  const targets = new Map<string, number>();
  for (const l of order.lines) {
    const cat = categoryOf(l);
    const sameProduct = won.filter((w) => w.productId === l.productId);
    const nearQty = sameProduct.filter((w) => w.qty >= l.qty / 2 && w.qty <= l.qty * 2);
    let pool = nearQty.length >= 3 ? nearQty : sameProduct;
    let basis: LineEvidence["basis"] = "product";
    if (pool.length < 3) {
      pool = won.filter((w) => w.category === cat);
      basis = "category";
    }
    if (pool.length < 3) {
      pool = won;
      basis = "all deals";
    }
    const xs = sortedBps(pool.map((w) => w.discountBps));
    const med = pctile(xs, 0.5);
    const cap = headroomBps(order, l, floorBps, MAX_MANUAL_DISCOUNT_BPS);
    const rec = Math.min(med, Math.max(cap, 0));
    targets.set(l.id, rec);
    perLine.push({
      lineId: l.id,
      productName: l.productName,
      recommendedBps: rec,
      count: pool.length,
      lowBps: pctile(xs, 0.25),
      highBps: pctile(xs, 0.75),
      basis,
      confidence:
        basis === "product" && pool.length >= 5
          ? "high"
          : pool.length >= 3 && basis !== "all deals"
            ? "medium"
            : "low",
    });
  }
  const option = build(
    order,
    targets,
    "Smart Price: median of prior won deals",
    floorBps,
    {
      id: "smart",
      label: "Smart Price",
      detail:
        "Each line gets the median discount conceded on similar lines in prior won deals, held to the margin floor.",
      withinFloor: true,
    },
    null,
  );
  if (!option) return null;
  const netNow = order.lines.reduce((a, l) => a + l.pricing.netTotalMinor, 0);
  const allBps = sortedBps(won.map((w) => w.discountBps));
  const weight = (c: LineEvidence["confidence"]) =>
    perLine.filter((p) => p.confidence === c).length / Math.max(1, perLine.length);
  const confidence = weight("high") >= 0.5 ? "high" : weight("low") <= 0.5 ? "medium" : "low";
  const similar = deals
    .filter((d) => d.currency === order.currency)
    .sort((a, b) => Math.abs(a.netMinor - netNow) - Math.abs(b.netMinor - netNow))
    .slice(0, 4)
    .map((d) => ({
      orderNumber: d.orderNumber,
      account: d.account,
      netMinor: d.netMinor,
      discountBps: d.discountBps,
      lines: d.lines.length,
    }));
  return {
    option,
    evidence: {
      deals: deals.length,
      lines: won.length,
      medianBps: pctile(allBps, 0.5),
      lowBps: pctile(allBps, 0.25),
      highBps: pctile(allBps, 0.75),
      confidence,
      similar,
      perLine,
    },
  };
}
