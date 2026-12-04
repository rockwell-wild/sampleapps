import { contractApproval } from "@/lib/contracts/approval-rule";
import { priceProductById } from "@/lib/pricing";
import { APPROVAL_DISCOUNT_BPS } from "@/lib/pricing/types";
import { APPROVAL_REVIEW_DISCOUNT_BPS } from "@/lib/contracts/approval-rule";
import { deepestDiscountBps } from "./approval";
import type { Order, OrderLine } from "./types";

export interface Outcome {
  netMinor: number;
  costMinor: number;
  /** Null when there is nothing to measure against. */
  marginBps: number | null;
  /** Which approvals this discount triggers: none, contract review, or discount approval first. */
  path: "none" | "review" | "approval";
  reasons: string[];
}

const settle = (lines: OrderLine[]): { net: number; cost: number } => ({
  net: lines.reduce((a, l) => a + l.pricing.netTotalMinor, 0),
  cost: lines.reduce((a, l) => a + l.pricing.costTotalMinor, 0),
});

const margin = (net: number, cost: number) =>
  net > 0 ? Math.round(((net - cost) / net) * 10_000) : null;

/** The outcome for an order exactly as it stands. */
export function currentOutcome(order: Order): Outcome {
  const { net, cost } = settle(order.lines);
  const deepest = Math.max(0, ...order.lines.map(deepestDiscountBps));
  const rule = contractApproval({ kind: "master" }, order);
  return {
    netMinor: net,
    costMinor: cost,
    marginBps: margin(net, cost),
    path: deepest > APPROVAL_DISCOUNT_BPS ? "approval" : rule.required ? "review" : "none",
    reasons: rule.reasons,
  };
}

/**
 * What the order would look like with one flat discount on every line, repriced by the same engine the
 * server uses. Nothing is saved. Returns null if any line cannot be repriced here.
 */
export function whatIf(order: Order, discountBps: number): Outcome | null {
  const lines: OrderLine[] = [];
  for (const l of order.lines) {
    const adjust = { ...l.adjust, discountBps, discountReason: "What-if" };
    const r = priceProductById(l.productId, order.currency, {
      qty: l.qty,
      termMonths: l.termMonths,
      selection: l.selection,
      customerType: l.customerType,
      asOf: l.asOf,
      adjust,
    });
    if (!r || !r.ok) return null;
    lines.push({ ...l, adjust, pricing: r });
  }
  const hypothetical: Order = { ...order, lines };
  const { net, cost } = settle(lines);
  const rule = contractApproval({ kind: "master" }, hypothetical);
  return {
    netMinor: net,
    costMinor: cost,
    marginBps: margin(net, cost),
    path: discountBps > APPROVAL_DISCOUNT_BPS ? "approval" : rule.required ? "review" : "none",
    reasons: rule.reasons,
  };
}

export const THRESHOLDS = {
  reviewBps: APPROVAL_REVIEW_DISCOUNT_BPS,
  approvalBps: APPROVAL_DISCOUNT_BPS,
};
