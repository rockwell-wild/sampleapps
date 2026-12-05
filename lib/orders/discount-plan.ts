import "server-only";
import { formatMoney } from "@/lib/money";
import { lineDiscountBps } from "@/lib/pricing/discount";
import { APPROVAL_DISCOUNT_BPS, APPROVAL_LIMIT_TEXT } from "@/lib/pricing/types";
import { repriceLine } from "./lines";
import type { Order, OrderLine } from "./types";

export interface DiscountPlan {
  matched: OrderLine[];
  edits: Array<{ lineId: string; adjust: NonNullable<OrderLine["adjust"]> | null }>;
  netBefore: number;
  netAfter: number;
  belowCost: number;
  needsApproval: boolean;
  invalid: string[];
}

/** Lines whose product name or SKU contains `match` (case-insensitive), or every line when none is given. */
export function matchLines(order: Order, match?: string): OrderLine[] {
  const q = match?.trim().toLowerCase();
  return order.lines.filter(
    (l) => !q || l.productName.toLowerCase().includes(q) || l.sku.toLowerCase().includes(q),
  );
}

/**
 * Plan a negotiated discount across lines, pricing each through the same engine the pricing sheet
 * uses. Used both to show the visitor what will change and, on confirm, to build the real edits.
 */
export function planDiscount(
  order: Order,
  discountBps: number,
  match?: string,
  reason?: string,
): DiscountPlan {
  const matched = matchLines(order, match);
  const edits: DiscountPlan["edits"] = [];
  const invalid: string[] = [];
  let netBefore = 0;
  let netAfter = 0;
  let belowCost = 0;
  let deepest = 0;
  for (const l of matched) {
    const { discountBps: _d, discountReason: _r, ...rest } = l.adjust ?? {};
    void _d;
    void _r;
    const adjust =
      discountBps > 0
        ? { ...rest, discountBps, ...(reason ? { discountReason: reason } : {}) }
        : Object.keys(rest).length
          ? rest
          : null;
    const r = repriceLine(order, l, { adjust });
    if (!r.ok) {
      invalid.push(`${l.productName}: ${r.errors[0] ?? "invalid"}`);
      continue;
    }
    edits.push({ lineId: l.id, adjust });
    deepest = Math.max(deepest, lineDiscountBps(adjust, r.line.pricing));
    netBefore += l.pricing.netTotalMinor;
    netAfter += r.line.pricing.netTotalMinor;
    if (r.line.pricing.netTotalMinor < r.line.pricing.costTotalMinor) belowCost++;
  }
  return {
    matched,
    edits,
    netBefore,
    netAfter,
    belowCost,
    needsApproval: deepest > APPROVAL_DISCOUNT_BPS,
    invalid,
  };
}

export const describePlan = (p: DiscountPlan, order: Order) => [
  `${p.edits.length} of ${order.lines.length} lines`,
  `Net ${formatMoney(p.netBefore, order.currency)} to ${formatMoney(p.netAfter, order.currency)}`,
  ...(p.belowCost ? [`${p.belowCost} lines would sit below cost`] : []),
  ...(p.needsApproval ? [`Above ${APPROVAL_LIMIT_TEXT}: flagged as needing approval`] : []),
];
