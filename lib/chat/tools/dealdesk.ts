import "server-only";
import { tool } from "ai";
import { z } from "zod";
import { getRequest } from "@/lib/dealdesk/store";
import { formatBps, formatMoney } from "@/lib/money";
import { describePlan, planDiscount } from "@/lib/orders/discount-plan";
import { impliedDiscountBps } from "@/lib/orders/implied-discount";
import { assertDraft } from "@/lib/orders/lines";
import type { Order } from "@/lib/orders/types";
import { MAX_MANUAL_DISCOUNT_BPS } from "@/lib/pricing/types";
import { readAs } from "../read";
import { CHAT_BUILD_QUOTE, SHARED_TOOLS } from "@/lib/dealdesk/tool-core";
import { chatTool } from "./core";
import { type Kit, asId } from "./kit";

const dealRequestRef = {
  requestId: z.string().regex(/^dr_[a-z0-9]{8}$/, "Expected a deal request id like dr_xxxxxxxx"),
  version: z.number().int().min(1).max(1000),
};

/**
 * Deal desk: a draft quote from a reviewed deal request, a target total turned into a confirmed discount,
 * and the stored price trace of a line. The request is named by id and version; the email never reaches
 * the model, and no input carries a price except the customer's own target, read from the stored request.
 */
export function dealdeskTools(k: Kit) {
  const { rc, ok, err, guarded, hc, refusedFor, pendingOutput } = k;
  return {
    build_quote_from_request: chatTool(k, CHAT_BUILD_QUOTE),

    propose_target_discount: tool({
      description:
        "When a deal request asks for a target total: code finds the smallest flat discount whose engine price reaches it, verifies it by pricing again, and shows the visitor the same confirmation card as adjust_order_pricing. The target comes from the stored request, never from you.",
      inputSchema: z.strictObject({ orderId: asId.order, ...dealRequestRef }),
      execute: guarded(async (i: { orderId: string; requestId: string; version: number }) => {
        const found = await getRequest(rc.store, rc.sid, i.requestId, i.version);
        if (!found.ok)
          return err(found.code === "not_found" ? 404 : 409, found.code, found.message);
        const ask = found.rec.request.discountAsk;
        if (ask.kind !== "target_total")
          return err(422, "no_target", "That deal request does not ask for a target total.");
        const o = await readAs<Order>(rc, "order", i.orderId);
        if (!o) return err(404, "not_found", "Order not found");
        if (ask.targetTotal.currency !== o.currency)
          return err(
            422,
            "currency_mismatch",
            `The target is in ${ask.targetTotal.currency} and the order is in ${o.currency}.`,
          );
        const refused = await refusedFor(["orders.editLinesBatch"], o.id);
        if (refused) return refused;
        try {
          await assertDraft(hc(), o);
        } catch {
          return err(409, "order_locked", "Pricing is locked once the order has a contract.");
        }
        const target = ask.targetTotal.amountMinor;
        const want = formatMoney(target, o.currency);
        const r = impliedDiscountBps(o, target);
        if (r.kind === "not_priceable")
          return err(422, "not_priceable", "A line on this order cannot be repriced here.");
        if (r.kind === "met")
          return ok({
            order: o.number,
            target: want,
            net: formatMoney(r.netMinor, o.currency),
            note: "The order is already at or below the customer's target. No discount is needed.",
          });
        if (r.kind === "beyond_limit")
          return err(
            422,
            "beyond_limit",
            `Reaching ${want} needs more than the ${MAX_MANUAL_DISCOUNT_BPS / 100}% limit on a negotiated discount. At ${MAX_MANUAL_DISCOUNT_BPS / 100}% the order is ${formatMoney(r.netAtLimitMinor, o.currency)}.`,
          );
        const reason = "Customer target total";
        const plan = planDiscount(o, r.bps, undefined, reason);
        if (plan.invalid.length)
          return err(422, "invalid_adjustment", "The discount does not apply to some lines.", {
            errors: plan.invalid.slice(0, 5),
          });
        const pct = formatBps(r.bps);
        return pendingOutput({
          kind: "adjust_pricing",
          summary: `Apply a ${pct} discount on ${o.number} to reach the customer's target of ${want}`,
          facts: [
            `Target from the request: ${want}. Engine net at ${pct}: ${formatMoney(r.netMinor, o.currency)}.`,
            ...describePlan(plan, o),
          ],
          args: { orderId: o.id, discountBps: r.bps, reason },
        });
      }),
    }),

    explain_line_price: chatTool(k, SHARED_TOOLS.explain_line_price),
  };
}
