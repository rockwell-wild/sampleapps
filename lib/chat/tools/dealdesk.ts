import "server-only";
import { tool } from "ai";
import { z } from "zod";
import { buildQuoteFromRequest, type BuildReport } from "@/lib/dealdesk/build-quote";
import { getRequest } from "@/lib/dealdesk/store";
import { formatBps, formatMoney } from "@/lib/money";
import { describePlan, planDiscount } from "@/lib/orders/discount-plan";
import { impliedDiscountBps } from "@/lib/orders/implied-discount";
import { assertDraft } from "@/lib/orders/lines";
import { orderNet } from "@/lib/orders/totals";
import type { Order } from "@/lib/orders/types";
import { MAX_MANUAL_DISCOUNT_BPS } from "@/lib/pricing/types";
import { CHAT } from "../config";
import { readAs } from "../read";
import { orderCard, safeText } from "../summarize";
import type { ChatCard } from "../types";
import { type Kit, asId } from "./kit";

const dealRequestRef = {
  requestId: z.string().regex(/^dr_[a-z0-9]{8}$/, "Expected a deal request id like dr_xxxxxxxx"),
  version: z.number().int().min(1).max(1000),
};

const DECISION_LABEL = {
  allowed: "Allowed",
  needs_approval: "Needs approval",
  route_to_legal: "Sent to legal",
  refuse: "Refused",
} as const;

/** The order card plus what the visitor must know whatever the model writes: policy and open lines. */
function buildCard(r: BuildReport, card: ChatCard): ChatCard {
  const facts = [
    ...(card.facts ?? []),
    ...r.policy.map((p) => safeText(`${DECISION_LABEL[p.decision]}: ${p.ask}`, 120)),
    ...(r.needsClarification.length + r.invalid.length
      ? [`${r.needsClarification.length + r.invalid.length} requested line(s) need a decision`]
      : []),
    ...(r.legalTaskId ? ["Legal review task created"] : []),
  ];
  return { ...card, facts: facts.slice(0, 10) };
}

/** The build report as the model sees it: short, formatted by code, and under the tool-result cap. */
function buildView(r: BuildReport) {
  const o = r.order;
  const view = {
    request: r.request.summary.map((l) => safeText(l, 200)),
    account: r.account
      ? {
          id: r.account.id,
          name: safeText(r.account.name, 80),
          how: r.account.how,
          notes: r.account.notes,
        }
      : null,
    order: o
      ? {
          id: o.id,
          number: o.number,
          currency: o.currency,
          netTotal: formatMoney(orderNet(o), o.currency),
          lines: r.added.map(({ hint, line, notes }) => ({
            lineId: line.id,
            product: line.productName,
            fromRequest: safeText(hint, 60),
            qty: line.qty,
            termMonths: line.termMonths,
            net: formatMoney(line.pricing.netTotalMinor, o.currency),
            ...(notes.length ? { notes } : {}),
          })),
        }
      : null,
    needsClarification: r.needsClarification.map((c) => ({
      line: c.index + 1,
      asked: safeText(c.hint, 60),
      reason: safeText(c.reason, 160),
      ...(c.candidates ? { candidates: c.candidates.map((x) => `${x.name} (${x.sku})`) } : {}),
    })),
    notAdded: r.invalid.map((c) => ({
      line: c.index + 1,
      asked: safeText(c.hint, 60),
      product: c.productName,
      reasons: c.reasons.slice(0, 3),
    })),
    approval: r.approval,
    policy: r.policy.map((p) => ({
      ask: safeText(p.ask, 120),
      category: p.category,
      decision: p.decision,
      reason: p.reason,
    })),
    legalTask: r.legalTaskId,
    next: r.next,
  };
  // Keep under the cap: notes go first, then trailing lines.
  const fits = () => JSON.stringify(view).length <= CHAT.maxToolOutputChars - 400;
  if (!fits() && view.order)
    view.order.lines = view.order.lines.map(({ notes: _n, ...l }) => (void _n, l));
  while (!fits() && view.order && view.order.lines.length > 1) view.order.lines.pop();
  return view;
}

/**
 * Deal desk: a draft quote from a reviewed deal request, a target total turned into a confirmed discount,
 * and the stored price trace of a line. The request is named by id and version; the email never reaches
 * the model, and no input carries a price except the customer's own target, read from the stored request.
 */
export function dealdeskTools(k: Kit) {
  const { rc, ok, err, guarded, hc, refusedFor, pendingOutput } = k;
  return {
    build_quote_from_request: tool({
      description:
        "Build a draft quote from a deal request the visitor pasted and reviewed (id dr_xxxxxxxx and its version). Code resolves the account and products, creates a draft order with every resolvable line in one batch call, and returns engine prices, lines that need a decision, approval flags, a policy decision for each non-standard ask, and the next steps. You never see the email; never invent its contents.",
      inputSchema: z.strictObject(dealRequestRef),
      execute: guarded(async (i: { requestId: string; version: number }) => {
        const r = await buildQuoteFromRequest(rc, i);
        if (!r.ok) return err(r.status, r.code, r.message);
        return ok(
          buildView(r),
          r.order ? buildCard(r, orderCard(r.order)) : undefined,
          r.order ? 201 : 200,
        );
      }),
    }),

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

    explain_line_price: tool({
      description:
        "Read only. The stored price trace of an order's lines as short steps written by code (list, options, volume tier, promotion, ramp, negotiated discount, net, rebate), each with its amount and reason. Use it to explain a price: name the step a discount came from, and never compute one yourself.",
      inputSchema: z.strictObject({
        orderId: asId.order,
        lineId: z
          .string()
          .regex(/^ln_[a-z0-9]{8}$/)
          .optional(),
        product: z.string().trim().min(1).max(60).optional(),
      }),
      execute: guarded(async (i: { orderId: string; lineId?: string; product?: string }) => {
        const o = await readAs<Order>(rc, "order", i.orderId);
        if (!o) return err(404, "not_found", "Order not found");
        const needle = i.product?.toLowerCase();
        const lines = o.lines.filter((l) =>
          i.lineId
            ? l.id === i.lineId
            : needle
              ? `${l.productName} ${l.sku}`.toLowerCase().includes(needle)
              : true,
        );
        if (!lines.length) return err(404, "no_lines", "No line on that order matches.");
        const money = (n: number) => formatMoney(n, o.currency);
        const shown = lines.slice(0, 4).map((l) => {
          const applied = l.pricing.steps.filter((st) => st.applied);
          return {
            lineId: l.id,
            product: l.productName,
            qty: l.qty,
            termMonths: l.termMonths,
            steps: applied.map((st) =>
              safeText(
                st.kind === "list" || st.kind === "net"
                  ? `${st.label}: ${money(st.runningMinor)}. ${st.reason}`
                  : `${st.label}: ${st.deltaMinor < 0 ? "-" : "+"}${money(Math.abs(st.deltaMinor))}. ${st.reason}`,
                200,
              ),
            ),
            notApplied: l.pricing.steps.length - applied.length,
            net: money(l.pricing.netTotalMinor),
          };
        });
        return ok({
          order: o.number,
          lines: shown,
          ...(lines.length > shown.length
            ? { note: `${lines.length - shown.length} more lines; ask for one by lineId.` }
            : {}),
        });
      }),
    }),
  };
}
