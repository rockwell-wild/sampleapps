import "server-only";
import { formatBps, formatMoney } from "@/lib/money";
import { describePlan, planDiscount } from "@/lib/orders/discount-plan";
import { impliedDiscountBps } from "@/lib/orders/implied-discount";
import { assertDraft } from "@/lib/orders/lines";
import type { Order } from "@/lib/orders/types";
import { MAX_MANUAL_DISCOUNT_BPS } from "@/lib/pricing/types";
import type { ToolOutput } from "../types";
import type { Kit } from "./kit";

/**
 * The discount confirmation card, made by code. adjust_order_pricing, propose_target_discount and the
 * chat build tool all come here, so a discount the visitor confirms is planned, checked and described the
 * same way whichever path asked for it. Nothing is applied: the result is a pending action the visitor
 * confirms or cancels, or a refusal explaining why there is no card.
 */

type KitPart = Pick<Kit, "ok" | "err" | "hc" | "refusedFor" | "pendingOutput">;

/** Shared checks: the visitor may edit the order's lines and the order is still a draft. */
async function editable(k: KitPart, o: Order): Promise<ToolOutput | null> {
  const refused = await k.refusedFor(["orders.editLinesBatch"], o.id);
  if (refused) return refused;
  try {
    await assertDraft(k.hc(), o);
  } catch {
    return k.err(409, "order_locked", "Pricing is locked once the order has a contract.");
  }
  return null;
}

/** A flat percent discount (0 clears it), optionally only on lines matching `match`. */
export async function percentDiscountCard(
  k: KitPart,
  o: Order,
  ask: { percent: number; match?: string; reason?: string },
): Promise<ToolOutput> {
  const blocked = await editable(k, o);
  if (blocked) return blocked;
  const bps = Math.round(ask.percent * 100);
  if (bps > MAX_MANUAL_DISCOUNT_BPS)
    return k.err(
      422,
      "beyond_limit",
      `The most a negotiated discount can be is ${MAX_MANUAL_DISCOUNT_BPS / 100}%.`,
    );
  const plan = planDiscount(o, bps, ask.match, ask.reason);
  if (!plan.matched.length) return k.err(404, "no_lines", "No lines on that order match.");
  if (plan.invalid.length)
    return k.err(422, "invalid_adjustment", "The discount does not apply to some lines.", {
      errors: plan.invalid.slice(0, 5),
    });
  return k.pendingOutput({
    kind: "adjust_pricing",
    summary: `${ask.percent === 0 ? "Clear the discount" : `Apply a ${ask.percent}% discount`} on ${o.number}${ask.match ? ` (${ask.match})` : ""}`,
    facts: describePlan(plan, o),
    args: { orderId: o.id, discountBps: bps, match: ask.match, reason: ask.reason },
  });
}

/** The smallest flat discount whose engine price reaches the customer's target total. */
export async function targetDiscountCard(k: KitPart, o: Order, target: { currency: string; amountMinor: number }): Promise<ToolOutput> {
  if (target.currency !== o.currency)
    return k.err(
      422,
      "currency_mismatch",
      `The target is in ${target.currency} and the order is in ${o.currency}.`,
    );
  const blocked = await editable(k, o);
  if (blocked) return blocked;
  const want = formatMoney(target.amountMinor, o.currency);
  const r = impliedDiscountBps(o, target.amountMinor);
  if (r.kind === "not_priceable")
    return k.err(422, "not_priceable", "A line on this order cannot be repriced here.");
  if (r.kind === "met")
    return k.ok({
      order: o.number,
      target: want,
      net: formatMoney(r.netMinor, o.currency),
      note: "The order is already at or below the customer's target. No discount is needed.",
    });
  if (r.kind === "beyond_limit")
    return k.err(
      422,
      "beyond_limit",
      `Reaching ${want} needs more than the ${MAX_MANUAL_DISCOUNT_BPS / 100}% limit on a negotiated discount. At ${MAX_MANUAL_DISCOUNT_BPS / 100}% the order is ${formatMoney(r.netAtLimitMinor, o.currency)}.`,
    );
  const reason = "Customer target total";
  const plan = planDiscount(o, r.bps, undefined, reason);
  if (plan.invalid.length)
    return k.err(422, "invalid_adjustment", "The discount does not apply to some lines.", {
      errors: plan.invalid.slice(0, 5),
    });
  const pct = formatBps(r.bps);
  return k.pendingOutput({
    kind: "adjust_pricing",
    summary: `Apply a ${pct} discount on ${o.number} to reach the customer's target of ${want}`,
    facts: [
      `Target from the request: ${want}. Engine net at ${pct}: ${formatMoney(r.netMinor, o.currency)}.`,
      ...describePlan(plan, o),
    ],
    args: { orderId: o.id, discountBps: r.bps, reason },
  });
}
