import "server-only";
import { z } from "zod";
import type { Account } from "@/lib/accounts/schema";
import { ApiError, notFound } from "@/lib/api/errors";
import { defineEndpoint, json } from "@/lib/api/endpoint";
import { getRecord, listRecords, newId, putRecord, expectRev, revField } from "@/lib/data/records";
import { MAX_LINES_PER_ORDER, type Order, type OrderLine } from "@/lib/orders/types";
import {
  APPROVAL_COMMENT_MAX,
  MAX_APPROVAL_ENTRIES,
  approvalState,
  fingerprint,
  type ApprovalEntry,
} from "@/lib/orders/approval";
import { assertDraft, buildLine, repriceLine } from "@/lib/orders/lines";
import { smartPrice, solveTarget, toWonDeal, type SmartEvidence } from "@/lib/orders/price-plan";
import { assertOwner, need } from "@/lib/access/enforce";
import { userName } from "@/lib/access/model";
import { adjustSchema, groupName, lineInputSchema } from "./schemas";
import { orderNet } from "@/lib/orders/totals";
import { linesKey } from "@/lib/orders/finalize";
import { idPattern } from "@/lib/ids";
import { SEQ, nextNumber } from "@/lib/data/sequence";
import { paginate, pageParams } from "@/lib/data/page";
import { orderSummary } from "@/lib/orders/summary";
import {
  linesAdded,
  linesArranged,
  linesEdited,
  linesRemoved,
  order as orderSchema,
  orderSummaryPage,
  pricePlan,
} from "@/lib/api/responses/commerce";

const now = () => new Date().toISOString();

export const listOrders = defineEndpoint({
  name: "orders.list",
  method: "GET",
  path: "/api/v1/orders",
  output: orderSummaryPage,
  input: z.strictObject(pageParams),
  async run(ctx, input) {
    // Summaries: an order's lines can be hundreds of KB, so the list carries their count and net total
    // and `GET /api/v1/orders/:id` the lines themselves.
    const page = paginate(await listRecords<Order>(ctx, "order"), input);
    return json({ ...page, data: page.data.map(orderSummary) });
  },
});

export const getOrder = defineEndpoint({
  name: "orders.get",
  method: "GET",
  path: "/api/v1/orders/:id",
  output: orderSchema,
  async run(ctx) {
    const o = await getRecord<Order>(ctx, "order", ctx.params.id!);
    if (!o) throw notFound("Order");
    return json(o);
  },
});

export const createOrder = defineEndpoint({
  name: "orders.create",
  method: "POST",
  path: "/api/v1/orders",
  output: orderSchema,
  input: z.strictObject({ accountId: z.string().regex(idPattern("acc")) }),
  async run(ctx, input) {
    const account = await getRecord<Account>(ctx, "account", input.accountId);
    if (!account) throw notFound("Account");
    const t = now();
    const order: Order = {
      id: newId("ord"),
      number: await nextNumber(ctx, SEQ.order),
      accountId: account.id,
      currency: account.currency,
      status: "draft",
      lines: [],
      rev: 1,
      createdAt: t,
      updatedAt: t,
    };
    await putRecord(ctx, "order", order, true);
    return json(order, 201);
  },
});

/** Prices server-side (authoritative) and stores the full trace on the line. */
export const addOrderLine = defineEndpoint({
  name: "orders.addLine",
  method: "POST",
  path: "/api/v1/orders/:id/lines",
  output: orderSchema,
  input: lineInputSchema,
  async run(ctx, input) {
    const order = await getRecord<Order>(ctx, "order", ctx.params.id!);
    if (!order) throw notFound("Order");
    await assertDraft(ctx, order);
    if (order.lines.length >= MAX_LINES_PER_ORDER)
      throw new ApiError(409, "limit_reached", `At most ${MAX_LINES_PER_ORDER} lines per order`);
    const account = await getRecord<Account>(ctx, "account", order.accountId);
    if (!account) throw notFound("Account");
    const line = buildLine(order, account, input, now());
    const updated: Order = {
      ...order,
      lines: [...order.lines, line],
      rev: order.rev + 1,
      updatedAt: now(),
    };
    await putRecord(ctx, "order", updated, false);
    return json(updated, 201);
  },
});

/** Change the deal terms on one line (discount, uplift, ramp). Reprices server-side; only while the order is a draft. */
export const adjustOrderLine = defineEndpoint({
  name: "orders.adjustLine",
  method: "PATCH",
  path: "/api/v1/orders/:id/lines/:lineId",
  output: orderSchema,
  input: adjustSchema.extend({ rev: revField }),
  async run(ctx, { rev, ...input }) {
    const order = await getRecord<Order>(ctx, "order", ctx.params.id!);
    if (!order) throw notFound("Order");
    expectRev(ctx, "order", order, rev);
    await assertDraft(ctx, order);
    const line = order.lines.find((l) => l.id === ctx.params.lineId);
    if (!line) throw notFound("Line");
    const r = repriceLine(order, line, { adjust: input });
    if (!r.ok)
      throw new ApiError(422, "invalid_adjustment", "These terms do not apply to this line", {
        errors: r.errors,
      });
    const updated: Order = {
      ...order,
      lines: order.lines.map((l) => (l.id === line.id ? r.line : l)),
      rev: order.rev + 1,
      updatedAt: now(),
    };
    await putRecord(ctx, "order", updated, false);
    return json(updated);
  },
});

export const removeOrderLine = defineEndpoint({
  name: "orders.removeLine",
  method: "DELETE",
  path: "/api/v1/orders/:id/lines/:lineId",
  output: orderSchema,
  async run(ctx) {
    const order = await getRecord<Order>(ctx, "order", ctx.params.id!);
    if (!order) throw notFound("Order");
    await assertDraft(ctx, order);
    if (!order.lines.some((l) => l.id === ctx.params.lineId)) throw notFound("Line");
    const updated: Order = {
      ...order,
      lines: order.lines.filter((l) => l.id !== ctx.params.lineId),
      rev: order.rev + 1,
      updatedAt: now(),
    };
    await putRecord(ctx, "order", updated, false);
    return json(updated);
  },
});

/* ---------------------------------------------------------------------------
 * Batch operations for large orders. Each is all-or-nothing and returns only what changed,
 * so a 300-line order does not travel on every edit.
 * ------------------------------------------------------------------------- */

const lineId = z.string().regex(/^ln_[a-z0-9]{8}$/);
export const MAX_BATCH = 100;

export const addOrderLinesBatch = defineEndpoint({
  name: "orders.addLinesBatch",
  method: "POST",
  path: "/api/v1/orders/:id/lines/batch",
  output: linesAdded,
  input: z.strictObject({ lines: z.array(lineInputSchema).min(1).max(MAX_BATCH) }),
  async run(ctx, input) {
    const order = await getRecord<Order>(ctx, "order", ctx.params.id!);
    if (!order) throw notFound("Order");
    await assertDraft(ctx, order);
    if (order.lines.length + input.lines.length > MAX_LINES_PER_ORDER)
      throw new ApiError(409, "limit_reached", `At most ${MAX_LINES_PER_ORDER} lines per order`);
    const account = await getRecord<Account>(ctx, "account", order.accountId);
    if (!account) throw notFound("Account");
    const errors: Array<{ row: number; message: string }> = [];
    const added: OrderLine[] = [];
    input.lines.forEach((l, i) => {
      try {
        added.push(buildLine(order, account, l, now()));
      } catch (e) {
        const message =
          e instanceof ApiError
            ? (((e.details as { errors?: string[] } | undefined)?.errors ?? [])[0] ?? e.message)
            : "Invalid line";
        errors.push({ row: i + 1, message });
      }
    });
    if (errors.length)
      throw new ApiError(422, "invalid_lines", "Some lines are not valid. Nothing was added.", {
        errors,
      });
    const rev = order.rev + 1;
    await putRecord(
      ctx,
      "order",
      { ...order, lines: [...order.lines, ...added], rev, updatedAt: now() } satisfies Order,
      false,
    );
    return json({ rev, added }, 201);
  },
});

const lineEdit = z.strictObject({
  lineId,
  qty: z.number().int().min(1).max(100_000).optional(),
  termMonths: z.number().int().min(0).max(120).optional(),
  /** Replaces the line's deal terms. null clears them. */
  adjust: adjustSchema.nullable().optional(),
});

export const editOrderLinesBatch = defineEndpoint({
  name: "orders.editLinesBatch",
  method: "PATCH",
  path: "/api/v1/orders/:id/lines",
  output: linesEdited,
  input: z.strictObject({
    edits: z.array(lineEdit).min(1).max(MAX_LINES_PER_ORDER),
    rev: revField,
  }),
  async run(ctx, input) {
    const order = await getRecord<Order>(ctx, "order", ctx.params.id!);
    if (!order) throw notFound("Order");
    expectRev(ctx, "order", order, input.rev);
    await assertDraft(ctx, order);
    const byId = new Map(order.lines.map((l) => [l.id, l]));
    const errors: Array<{ lineId: string; message: string }> = [];
    const next = new Map<string, OrderLine>();
    for (const e of input.edits) {
      const line = byId.get(e.lineId);
      if (!line) {
        errors.push({ lineId: e.lineId, message: "Line not found" });
        continue;
      }
      const r = repriceLine(order, next.get(e.lineId) ?? line, e);
      if (r.ok) next.set(e.lineId, r.line);
      else errors.push({ lineId: e.lineId, message: r.errors[0] ?? "Invalid" });
    }
    if (errors.length)
      throw new ApiError(422, "invalid_edits", "Some edits are not valid. Nothing was changed.", {
        errors,
      });
    const rev = order.rev + 1;
    await putRecord(
      ctx,
      "order",
      {
        ...order,
        lines: order.lines.map((l) => next.get(l.id) ?? l),
        rev,
        updatedAt: now(),
      } satisfies Order,
      false,
    );
    return json({ rev, updated: [...next.values()] });
  },
});

export const removeOrderLinesBatch = defineEndpoint({
  name: "orders.removeLinesBatch",
  method: "POST",
  path: "/api/v1/orders/:id/lines/remove",
  output: linesRemoved,
  input: z.strictObject({ lineIds: z.array(lineId).min(1).max(MAX_LINES_PER_ORDER) }),
  async run(ctx, input) {
    const order = await getRecord<Order>(ctx, "order", ctx.params.id!);
    if (!order) throw notFound("Order");
    await assertDraft(ctx, order);
    const drop = new Set(input.lineIds);
    const rev = order.rev + 1;
    const lines = order.lines.filter((l) => !drop.has(l.id));
    await putRecord(
      ctx,
      "order",
      { ...order, lines, rev, updatedAt: now() } satisfies Order,
      false,
    );
    return json({ rev, removed: order.lines.length - lines.length });
  },
});

/**
 * PATCH /api/v1/orders/:id/arrange : put the lines in a new order and/or name their groups. Nothing is
 * repriced and the approval is unaffected (it covers lines, not their order).
 */
export const arrangeOrderLines = defineEndpoint({
  name: "orders.arrange",
  method: "PATCH",
  path: "/api/v1/orders/:id/arrange",
  output: linesArranged,
  input: z.strictObject({
    /** Every line id, in the new order. */
    order: z.array(lineId).min(1).max(MAX_LINES_PER_ORDER),
    /** Line id to group name; null takes the line out of its group. Lines not listed keep theirs. */
    groups: z.record(lineId, groupName.nullable()).optional(),
    rev: revField,
  }),
  async run(ctx, input) {
    const order = await getRecord<Order>(ctx, "order", ctx.params.id!);
    if (!order) throw notFound("Order");
    expectRev(ctx, "order", order, input.rev);
    await assertDraft(ctx, order);
    const byId = new Map(order.lines.map((l) => [l.id, l]));
    const ids = new Set(input.order);
    if (
      ids.size !== input.order.length ||
      ids.size !== byId.size ||
      input.order.some((id) => !byId.has(id))
    )
      throw new ApiError(
        422,
        "validation_failed",
        "The new order must list every line of the order exactly once",
      );
    const groups = input.groups ?? {};
    for (const id of Object.keys(groups))
      if (!byId.has(id)) throw new ApiError(422, "validation_failed", "Unknown line in groups");
    const lines: OrderLine[] = input.order.map((id) => {
      const l = byId.get(id)!;
      if (!(id in groups)) return l;
      const { group: _g, ...rest } = l;
      void _g;
      return groups[id] ? { ...rest, group: groups[id]! } : rest;
    });
    const rev = order.rev + 1;
    await putRecord(
      ctx,
      "order",
      { ...order, lines, rev, updatedAt: now() } satisfies Order,
      false,
    );
    // Only what changed shape travels back: a 300 line order should not cross the wire for a drag.
    return json({
      rev,
      order: input.order,
      groups: Object.fromEntries(lines.flatMap((l) => (l.group ? [[l.id, l.group]] : []))),
    });
  },
});

/**
 * POST /api/v1/orders/:id/approval : request, approve or reject the order's discounts. Approvals
 * are tied to the exact discounted lines, so changing them afterwards asks for approval again.
 * In this demo one visitor plays both the requester and the approver.
 */
export const decideOrderApproval = defineEndpoint({
  name: "orders.approval",
  method: "POST",
  path: "/api/v1/orders/:id/approval",
  output: orderSchema,
  input: z.strictObject({
    action: z.enum(["request", "approve", "reject"]),
    comment: z.string().trim().max(APPROVAL_COMMENT_MAX).optional(),
  }),
  async run(ctx, input) {
    // Anyone who can edit the order may ask for approval; deciding takes the approve permission.
    await need(ctx, input.action === "request" ? "order:edit" : "order:approve");
    const order = await getRecord<Order>(ctx, "order", ctx.params.id!);
    if (!order) throw notFound("Order");
    // Asking for approval is a change to the order, so it takes its owner (or a manager).
    if (input.action === "request") await assertOwner(ctx, "order", order);
    await assertDraft(ctx, order);
    const state = approvalState(order);
    const allowed =
      input.action === "request"
        ? state === "required" || state === "rejected"
        : state === "pending";
    if (!allowed)
      throw new ApiError(
        409,
        "invalid_state",
        `Cannot ${input.action} while approval is ${state}`,
        {
          state,
        },
      );
    const history = order.approvals ?? [];
    if (history.length >= MAX_APPROVAL_ENTRIES)
      throw new ApiError(409, "limit_reached", "Approval history is full for this order");
    const entry: ApprovalEntry = {
      at: now(),
      action:
        input.action === "request"
          ? "requested"
          : input.action === "approve"
            ? "approved"
            : "rejected",
      // The person Run as is set to: approval history shows who asked and who decided.
      actor: userName(ctx.userId),
      ...(input.comment ? { comment: input.comment } : {}),
      fingerprint: fingerprint(order),
    };
    const updated: Order = {
      ...order,
      approvals: [...history, entry],
      rev: order.rev + 1,
      updatedAt: now(),
    };
    await putRecord(ctx, "order", updated, false);
    return json(updated);
  },
});

/**
 * POST /api/v1/orders/:id/finalize: the visitor is done pricing in the cart. Records a key of the lines as
 * they are now; documents are made from the finalized order, and any later change to a line reopens the
 * cart (lib/orders/finalize.ts). Takes the order's owner (or a manager), like any order change.
 */
export const finalizeOrder = defineEndpoint({
  name: "orders.finalize",
  method: "POST",
  path: "/api/v1/orders/:id/finalize",
  output: orderSchema,
  input: z.strictObject({ rev: revField }),
  async run(ctx, input) {
    const order = await getRecord<Order>(ctx, "order", ctx.params.id!);
    if (!order) throw notFound("Order");
    expectRev(ctx, "order", order, input.rev);
    await assertDraft(ctx, order);
    if (!order.lines.length)
      throw new ApiError(409, "invalid_state", "Add at least one line to the cart first.");
    const updated: Order = {
      ...order,
      finalized: { at: now(), by: userName(ctx.userId), key: linesKey(order.lines) },
      rev: order.rev + 1,
      updatedAt: now(),
    };
    await putRecord(ctx, "order", updated, false);
    return json(updated);
  },
});

const planInput = z.discriminatedUnion("mode", [
  z.strictObject({
    mode: z.literal("target"),
    /** Wanted net total in minor units of the order currency. */
    targetNetMinor: z.number().int().min(0).max(1_000_000_000_000),
    marginFloorBps: z.number().int().min(0).max(9_500).default(2_000),
  }),
  z.strictObject({
    mode: z.literal("smart"),
    marginFloorBps: z.number().int().min(0).max(9_500).default(2_000),
  }),
]);

/**
 * POST /api/v1/orders/:id/price-plan : preview only, nothing is written. `target` finds discounts
 * that reach a net price inside a margin floor (or the best alternatives); `smart` recommends
 * discounts from prior won deals. Apply a plan with PATCH /api/v1/orders/:id/lines.
 */
export const planOrderPricing = defineEndpoint({
  name: "orders.pricePlan",
  method: "POST",
  path: "/api/v1/orders/:id/price-plan",
  output: pricePlan,
  input: planInput,
  async run(ctx, input) {
    const order = await getRecord<Order>(ctx, "order", ctx.params.id!);
    if (!order) throw notFound("Order");
    if (!order.lines.length)
      throw new ApiError(409, "empty_order", "Add lines before planning a price");
    if (input.mode === "target") {
      const options = solveTarget(order, input.targetNetMinor, input.marginFloorBps);
      const net = orderNet(order);
      return json({
        mode: "target",
        netNow: net,
        alreadyAtTarget: input.targetNetMinor >= net,
        options,
        evidence: null as SmartEvidence | null,
      });
    }
    const [orders, accounts] = await Promise.all([
      listRecords<Order>(ctx, "order"),
      listRecords<Account>(ctx, "account"),
    ]);
    const names = new Map(accounts.map((a) => [a.id, a.name]));
    const deals = orders
      .filter((o) => o.id !== order.id && o.contractId && o.lines.length)
      .map((o) => toWonDeal(o, names.get(o.accountId) ?? "Customer"));
    const plan = smartPrice(order, deals, input.marginFloorBps);
    const netNow = orderNet(order);
    return json({
      mode: "smart",
      netNow,
      alreadyAtTarget: false,
      options: plan ? [plan.option] : [],
      evidence: plan?.evidence ?? null,
    });
  },
});
