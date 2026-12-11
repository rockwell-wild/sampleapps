import "server-only";
import { z } from "zod";
import { defineEndpoint, invoke, json, tooMany, type HandlerCtx } from "@/lib/api/endpoint";
import { ApiError } from "@/lib/api/errors";
import { handoffOpened, handoffView } from "@/lib/api/responses/assistant";
import { hctx, type RunCtx } from "@/lib/chat/run";
import { getRecord } from "@/lib/data/records";
import { expiresAt, markApplied, readHandoff, type Handoff } from "@/lib/dealdesk/handoff";
import { formatBps, formatMoney } from "@/lib/money";
import { deepestDiscountBps } from "@/lib/orders/approval";
import { currentOutcome, whatIf, type Outcome } from "@/lib/orders/deal-health";
import { planDiscount } from "@/lib/orders/discount-plan";
import { assertDraft } from "@/lib/orders/lines";
import type { Order } from "@/lib/orders/types";
import { APPROVAL_DISCOUNT_BPS, MAX_MANUAL_DISCOUNT_BPS } from "@/lib/pricing/types";
import { consume } from "@/lib/rate-limit";
import { markShared } from "@/lib/workspace";
import { editOrderLinesBatch } from "./orders";

/**
 * The review page's API for a connected agent's hand-off (lib/dealdesk/handoff.ts). The link id is the
 * capability: it names one order in the agent's workspace, and these endpoints read and change only that
 * order there. Applying a discount goes through the same planning and the same line handler as the
 * chat's confirmation card, with the order endpoints' permission and draft checks run in that workspace,
 * and is recorded as a person's change, not the assistant's. Nothing here takes a price: a percent in,
 * engine figures out.
 */

const LABEL: Record<Outcome["path"], string> = {
  none: "No approval needed",
  review: "Contract needs approval before signing",
  approval: "Discount needs approval first",
};

const notFound = () =>
  new ApiError(404, "not_found", "This review link is not valid or has expired.");

/** A discount in percent with at most two decimals (whole basis points), up to the negotiated limit. */
const percentField = z
  .number()
  .min(0)
  .max(MAX_MANUAL_DISCOUNT_BPS / 100)
  .multipleOf(0.01);

interface Loaded {
  h: Handoff;
  rc: RunCtx;
  order: Order;
  account: string;
}

async function load(ctx: HandlerCtx): Promise<Loaded> {
  const id = ctx.params.id ?? "";
  const h = await readHandoff(ctx.store, id);
  if (!h) throw notFound();
  const rc: RunCtx = { sid: h.sid, ip: ctx.ip, store: ctx.store, emit: () => undefined };
  const wctx = { ...hctx(rc), source: "ui" as const };
  const order = await getRecord<Order>(wctx, "order", h.orderId);
  if (!order)
    throw new ApiError(
      410,
      "gone",
      "The order this link points to no longer exists. The agent's workspace may have expired.",
    );
  const acct = await getRecord<{ name: string }>(wctx, "account", order.accountId);
  return { h, rc, order, account: acct?.name ?? "Unknown account" };
}

async function isEditable(rc: RunCtx, order: Order): Promise<boolean> {
  if (order.status !== "draft") return false;
  try {
    await assertDraft({ ...hctx(rc), source: "ui" }, order);
    return true;
  } catch {
    return false;
  }
}

const outcome = (o: Outcome, bps: number, currency: Order["currency"]) => ({
  percent: bps / 100,
  net: formatMoney(o.netMinor, currency),
  margin: o.marginBps === null ? null : formatBps(o.marginBps),
  path: o.path,
  label: LABEL[o.path],
  reasons: o.reasons,
});

async function view(id: string, l: Loaded, previewBps: number | null) {
  const { h, order } = l;
  const deepest = Math.max(0, ...order.lines.map(deepestDiscountBps));
  const preview = previewBps === null ? null : whatIf(order, previewBps);
  return {
    id,
    status: h.applied ? ("applied" as const) : ("open" as const),
    expiresAt: expiresAt(h),
    order: {
      id: order.id,
      number: order.number,
      account: l.account,
      currency: order.currency,
      editable: await isEditable(l.rc, order),
      lines: order.lines.map((x) => ({
        product: x.productName,
        qty: x.qty,
        termMonths: x.termMonths,
        discountPercent: deepestDiscountBps(x) / 100,
        net: formatMoney(x.pricing.netTotalMinor, order.currency),
      })),
    },
    asks: h.asks,
    explanation: h.explanation,
    limits: {
      approvalAbovePercent: APPROVAL_DISCOUNT_BPS / 100,
      maxPercent: MAX_MANUAL_DISCOUNT_BPS / 100,
    },
    suggestedPercent: h.suggestedBps === null ? null : h.suggestedBps / 100,
    current: outcome(currentOutcome(order), deepest, order.currency),
    preview: preview && previewBps !== null ? outcome(preview, previewBps, order.currency) : null,
    applied: h.applied
      ? { percent: h.applied.bps / 100, at: new Date(h.applied.at).toISOString() }
      : null,
  };
}

/** GET /api/v1/dealdesk/handoffs/:id: the order, the ask and the engine's preview at `percent`. */
export const getHandoff = defineEndpoint({
  name: "dealdesk.getHandoff",
  method: "GET",
  path: "/api/v1/dealdesk/handoffs/:id",
  output: handoffView,
  input: z.strictObject({ percent: z.coerce.number().pipe(percentField).optional() }),
  async run(ctx, input) {
    const l = await load(ctx);
    const bps =
      input.percent !== undefined
        ? Math.round(input.percent * 100)
        : l.h.applied
          ? null
          : l.h.suggestedBps;
    return json(await view(ctx.params.id!, l, bps));
  },
});

/**
 * POST /api/v1/dealdesk/handoffs/:id/apply: a person applies a flat discount to every line of the order.
 * Planned by the engine; written by the same line handler the pricing sheet uses, in the agent's
 * workspace, so its permission, draft and approval rules apply. Above the approval threshold the order
 * is flagged for discount approval as it would be in the app.
 */
export const applyHandoff = defineEndpoint({
  name: "dealdesk.applyHandoff",
  method: "POST",
  path: "/api/v1/dealdesk/handoffs/:id/apply",
  output: handoffView,
  input: z.strictObject({ percent: percentField }),
  async run(ctx, input) {
    const l = await load(ctx);
    // The agent's workspace has its own write budget; a shared link cannot spend more of it than a person.
    const w = await consume("apiWriteSession", l.h.sid);
    if (!w.ok) throw tooMany("apiWriteSession", w);
    if (!(await isEditable(l.rc, l.order)))
      throw new ApiError(409, "order_locked", "Pricing is locked once the order has a contract.");
    const bps = Math.round(input.percent * 100);
    const plan = planDiscount(l.order, bps, undefined, "Customer request, applied in review");
    if (!plan.edits.length || plan.invalid.length)
      throw new ApiError(422, "invalid_adjustment", "The discount does not apply to some lines.", {
        errors: plan.invalid.slice(0, 5),
      });
    const { result } = await invoke(
      editOrderLinesBatch,
      hctx(l.rc, { id: l.order.id }),
      { edits: plan.edits, rev: l.order.rev },
      `/api/v1/orders/${l.order.id}/lines`,
      "ui",
    );
    if (result.status >= 400) {
      const e = (result.body as { error: { code: string; message: string } }).error;
      throw new ApiError(result.status, e.code, e.message);
    }
    await markApplied(ctx.store, ctx.params.id!, l.h, bps);
    const after = await load(ctx);
    return json(await view(ctx.params.id!, after, null));
  },
});

/**
 * POST /api/v1/dealdesk/handoffs/:id/open: this browser moves onto the agent's workspace, as joining with
 * a code does, to submit the order for approval or keep working on it in the app. Capped per IP like
 * joining; what the browser had before stays behind.
 */
export const openHandoff = defineEndpoint({
  name: "dealdesk.openHandoff",
  method: "POST",
  path: "/api/v1/dealdesk/handoffs/:id/open",
  output: handoffOpened,
  async run(ctx) {
    const limit = await consume("workspaceJoin", ctx.ip);
    if (!limit.ok) throw tooMany("workspaceJoin", limit);
    const l = await load(ctx);
    await markShared({ sid: l.h.sid, store: ctx.store });
    return { status: 200, body: { orderId: l.order.id }, moveTo: l.h.sid };
  },
});
